const WS_URL = "ws://localhost:8000/ws/session";
const FRAME_INTERVAL_MS = 125; // ~8 FPS; backend latest-frame-wins prevents lag
const MAX_VIDEO_WIDTH = 960;
const JPEG_QUALITY = 0.7;
const MAX_VIDEO_B64_CHARS = 1_500_000;
const MAX_AUDIO_B64_CHARS = 350_000;

const captureBadge = document.getElementById("capture-badge");
const wsStatusEl = document.getElementById("ws-status");
const frameCountEl = document.getElementById("frame-count");
const audioCountEl = document.getElementById("audio-count");
const errorMsgEl = document.getElementById("error-msg");
const reconnectBtn = document.getElementById("reconnect-btn");
const newSessionBtn = document.getElementById("new-session-btn");
const previewBtn = document.getElementById("preview-btn");
const randomFactBtn = document.getElementById("random-fact-btn");
const reminderBtn = document.getElementById("reminder-btn");
const notificationBtn = document.getElementById("notification-btn");
const asrDebugBtn = document.getElementById("asr-debug-btn");
const endBtn = document.getElementById("end-btn");
const videoEl = document.getElementById("capture-video");
const telemModeEl = document.getElementById("telem-mode");
const telemVisionEl = document.getElementById("telem-vision");
const telemAsrEl = document.getElementById("telem-asr");
const telemFacesEl = document.getElementById("telem-faces");

const canvas = document.createElement("canvas");
const ctx = canvas.getContext("2d");

let activeTabId = null;
let mediaStream = null;
let audioCtx = null;
let workletNode = null;
let frameTimer = null;
let ws = null;
let frameCount = 0;
let audioCount = 0;
let lastStreamId = null;
let sessionLive = false; // true from a successful start until the session ends; end_session goes out at most once
let sessionUrl = null; // origin + path of the call tab when capture started (to detect leaving the meeting)
let reminderPreview = null; // { person, untilMs }
let factPreview = null; // { seq, profilesById, chosenByProfileId, untilMs }
let factPreviewSeq = 0;
const avatarCache = new Map();

async function resolveAvatarDataUrl(url) {
  if (!url) return null;
  if (url.startsWith("data:")) return url;
  if (avatarCache.has(url)) return avatarCache.get(url);
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const mime = res.headers.get("content-type") || "image/jpeg";
    const buf = await res.arrayBuffer();
    const dataUrl = `data:${mime};base64,${arrayBufferToBase64(buf)}`;
    avatarCache.set(url, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

async function hydrateAvatars(msg) {
  const tasks = [];
  if (Array.isArray(msg?.active_people)) {
    for (const p of msg.active_people) {
      if (p.avatar_url) {
        tasks.push(resolveAvatarDataUrl(p.avatar_url).then((u) => { p.avatar_url = u; }));
      }
    }
  }
  if (Array.isArray(msg?.mentioned_people)) {
    for (const m of msg.mentioned_people) {
      if (Array.isArray(m.photo_urls)) {
        tasks.push(
          Promise.all(m.photo_urls.map((u) => resolveAvatarDataUrl(u))).then((urls) => {
            m.photo_urls = urls.filter(Boolean);
          })
        );
      }
    }
  }
  await Promise.all(tasks);
  return msg;
}

function sendToHud(message) {
  if (!activeTabId) return;
  chrome.tabs.sendMessage(activeTabId, message).catch(() => {});
}

function setError(message) {
  if (!message) {
    errorMsgEl.hidden = true;
    errorMsgEl.textContent = "";
    return;
  }
  errorMsgEl.hidden = false;
  errorMsgEl.textContent = message;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function connectWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  wsStatusEl.textContent = "Connecting...";
  reconnectBtn.hidden = true;
  const socket = new WebSocket(WS_URL);
  ws = socket;
  // Events from a dropped socket, or arriving after the session ended, must not touch the UI
  // (a late "close" or context_update would re-show the hidden HUD).
  const isCurrent = () => socket === ws && sessionLive;

  socket.addEventListener("open", () => {
    if (!isCurrent()) return;
    wsStatusEl.textContent = "Connected";
    reconnectBtn.hidden = true;
    sendToHud({ type: "HUD_SHOW", wsState: "Connected" });
  });

  socket.addEventListener("message", async (event) => {
    if (!isCurrent()) return;
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === "session_ended") {
        // Backend ended the call on its own (idle timeout) or acked our end_session.
        endSession("backend", { notifyBackend: false });
      } else if (msg.type === "context_update") {
        if (msg.telemetry) {
          if (msg.telemetry.processing_mode) telemModeEl.textContent = msg.telemetry.processing_mode;
          telemVisionEl.textContent =
            typeof msg.telemetry.vision_latency_ms === "number"
              ? `${msg.telemetry.vision_latency_ms} ms`
              : "—";
          telemAsrEl.textContent =
            typeof msg.telemetry.asr_latency_ms === "number"
              ? `${msg.telemetry.asr_latency_ms} ms`
              : "—";
          const faces = typeof msg.telemetry.faces_detected === "number" ? msg.telemetry.faces_detected : "—";
          const self = msg.telemetry.self_filtered ? "Yes" : "No";
          telemFacesEl.textContent = `${faces} / ${self}`;
        }
        await hydrateAvatars(msg);
        if (!isCurrent()) return;
        if (reminderPreview && Date.now() < reminderPreview.untilMs && (!msg.mentioned_people || msg.mentioned_people.length === 0)) {
          msg.mentioned_people = [{ ...reminderPreview.person, expires_in_ms: Math.max(100, reminderPreview.untilMs - Date.now()) }];
        }
        if (factPreview && Date.now() < factPreview.untilMs && Array.isArray(msg.active_people)) {
          for (const p of msg.active_people) {
            let chosen = factPreview.chosenByProfileId.get(p.profile_id);
            if (!chosen) {
              const prof = factPreview.profilesById.get(p.profile_id)
                || Array.from(factPreview.profilesById.values()).find((x) => x.name?.toLowerCase() === p.name?.toLowerCase());
              const facts = (prof?.facts || []).map((f) => f.display_text).filter(Boolean);
              if (facts.length > 0) {
                const text = facts[Math.floor(Math.random() * facts.length)];
                chosen = { fact_id: `debug-fact-${factPreview.seq}-${p.profile_id}`, display_text: text, photo_url: null };
                factPreview.chosenByProfileId.set(p.profile_id, chosen);
              }
            }
            if (chosen) {
              const existing = Array.isArray(p.highlighted_facts) ? p.highlighted_facts : [];
              if (!existing.some((f) => f.fact_id === chosen.fact_id)) {
                p.highlighted_facts = [...existing.slice(-1), chosen];
              }
            }
          }
        }
        sendToHud({ type: "HUD_UPDATE", payload: msg, wsState: "Connected" });
      } else if (msg.type === "error") {
        console.warn("Backend WS error:", msg);
      }
    } catch {
      // Ignore malformed server message.
    }
  });

  socket.addEventListener("close", () => {
    if (!isCurrent()) return;
    wsStatusEl.textContent = "Disconnected";
    sendToHud({ type: "HUD_UPDATE", payload: null, wsState: "Disconnected" });
    if (mediaStream) reconnectBtn.hidden = false;
  });

  socket.addEventListener("error", () => {
    if (!isCurrent()) return;
    wsStatusEl.textContent = "Unavailable (localhost:8000)";
    sendToHud({ type: "HUD_UPDATE", payload: null, wsState: "Unavailable" });
    if (mediaStream) reconnectBtn.hidden = false;
  });
}

function sendJson(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function captureAndSendFrame() {
  if (!videoEl.videoWidth || !videoEl.videoHeight) return;

  const targetWidth = Math.min(MAX_VIDEO_WIDTH, videoEl.videoWidth);
  const targetHeight = Math.round(videoEl.videoHeight * (targetWidth / videoEl.videoWidth));
  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
  }

  ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);
  const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  const prefix = "data:image/jpeg;base64,";
  if (!dataUrl.startsWith(prefix)) return;

  const dataB64 = dataUrl.slice(prefix.length);
  if (dataB64.length > MAX_VIDEO_B64_CHARS) return;

  frameCount += 1;
  frameCountEl.textContent = String(frameCount);
  sendJson({
    type: "video_frame",
    timestamp_ms: Date.now(),
    data_b64: dataB64,
  });
}

async function startCapture(streamId, tabId = null) {
  if (!streamId || streamId === lastStreamId) return;
  lastStreamId = streamId;
  await stopCapture();
  activeTabId = tabId ?? activeTabId;
  setError("");
  frameCount = 0;
  audioCount = 0;
  frameCountEl.textContent = "0";
  audioCountEl.textContent = "0";
  sendToHud({ type: "HUD_SHOW", wsState: "Connecting..." });

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: "tab",
          chromeMediaSourceId: streamId,
        },
      },
      video: {
        mandatory: {
          chromeMediaSource: "tab",
          chromeMediaSourceId: streamId,
        },
      },
    });

    // AudioContext loopback keeps the captured tab audible to the user.
    audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(mediaStream);
    source.connect(audioCtx.destination);

    try {
      await audioCtx.audioWorklet.addModule(chrome.runtime.getURL("pcm-worklet.js"));
      workletNode = new AudioWorkletNode(audioCtx, "pcm-16k-processor");
      workletNode.port.onmessage = (event) => {
        const dataB64 = arrayBufferToBase64(event.data);
        if (dataB64.length > MAX_AUDIO_B64_CHARS) return;
        audioCount += 1;
        audioCountEl.textContent = String(audioCount);
        sendJson({
          type: "audio_chunk",
          timestamp_ms: Date.now(),
          sample_rate: 16000,
          data_b64: dataB64,
        });
      };
      source.connect(workletNode);
    } catch (workletErr) {
      // Do not abort video face-tracking if AudioWorklet fails on a stale sidepanel context.
      console.warn("AudioWorklet unavailable:", workletErr);
    }

    // Chrome stops the capture (e.g. "Stop sharing", tab crash): end the session.
    mediaStream.getTracks().forEach((track) => {
      track.addEventListener("ended", () => endSession("track-ended"));
    });

    videoEl.srcObject = mediaStream;
    try {
      await videoEl.play();
    } catch (playErr) {
      if (playErr?.name !== "AbortError") throw playErr;
    }

    sessionLive = true;
    sessionUrl = null;
    connectWebSocket();
    frameTimer = setInterval(captureAndSendFrame, FRAME_INTERVAL_MS);
    if (activeTabId) {
      chrome.tabs
        .get(activeTabId)
        .then((tab) => {
          if (sessionLive) sessionUrl = callLocation(tab.url);
        })
        .catch(() => {});
    }

    captureBadge.textContent = "Capturing";
    captureBadge.className = "badge badge-live";
    endBtn.disabled = false;
  } catch (err) {
    setError(err?.message || "Failed to start tab capture.");
    await stopCapture();
  }
}

// Origin + path without trailing slash; query/hash changes inside a call app are ignored.
function callLocation(url) {
  try {
    const u = new URL(url);
    return u.origin + u.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

// The single way a live session ends (End button, HUD, tab closed/navigated, call left, track ended, backend).
async function endSession(reason, { notifyBackend = true } = {}) {
  if (!sessionLive) return;
  sessionLive = false; // flipped synchronously so racing triggers can't send end_session twice
  console.info("Ending session:", reason);
  if (notifyBackend) sendJson({ type: "end_session" });
  sendToHud({ type: "HUD_HIDE" });
  await stopCapture();
}

async function stopCapture() {
  sessionLive = false;
  sessionUrl = null;
  if (frameTimer) {
    clearInterval(frameTimer);
    frameTimer = null;
  }

  if (workletNode) {
    workletNode.disconnect();
    workletNode = null;
  }

  if (audioCtx) {
    await audioCtx.close().catch(() => {});
    audioCtx = null;
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }

  videoEl.pause();
  videoEl.srcObject = null;

  if (ws) {
    ws.close();
    ws = null;
  }

  captureBadge.textContent = "Idle";
  captureBadge.className = "badge badge-idle";
  wsStatusEl.textContent = "Disconnected";
  reconnectBtn.hidden = true;
  endBtn.disabled = true;
}

endBtn.addEventListener("click", () => {
  endSession("end-button");
});

reconnectBtn.addEventListener("click", () => {
  connectWebSocket();
});

newSessionBtn.addEventListener("click", async () => {
  if (sessionLive) {
    if (activeTabId) sendToHud({ type: "HUD_RESET_SESSION" });
    return;
  }

  const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const targetTabId = currentTab?.id ?? activeTabId;
  if (!targetTabId) return;
  activeTabId = targetTabId;

  setError("");
  newSessionBtn.disabled = true;
  try {
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId });
    await chrome.scripting
      .executeScript({ target: { tabId: targetTabId }, files: ["hud.js"] })
      .catch(() => {});
    sendToHud({ type: "HUD_RESET_SESSION" });
    await startCapture(streamId, targetTabId);
  } catch (err) {
    const msg = err?.message || "Failed to restart tab capture.";
    setError(
      msg.includes("invoked")
        ? "Click the extension icon in the toolbar to grant capture permission for this tab."
        : msg
    );
  } finally {
    newSessionBtn.disabled = false;
  }
});

let asrDebugVisible = false;
reminderBtn.addEventListener("click", async () => {
  let targetTabId = activeTabId;
  if (!targetTabId) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTabId = tab?.id ?? null;
    activeTabId = targetTabId;
  }
  if (!targetTabId) return;

  await chrome.scripting
    .executeScript({ target: { tabId: targetTabId }, files: ["hud.js"] })
    .catch(() => {});

  let person = {
    profile_id: "reminder-timur",
    name: "Timur",
    relationship: "Your Grandson",
    initials: "TM",
    last_spoken_human: null,
    facts: [
      "Lives in Munich",
      "Has a girlfriend named Laura",
      "Has a peanut allergy",
    ],
    photo_urls: [],
    expires_in_ms: 7000,
  };

  try {
    const res = await fetch("http://localhost:8000/api/profiles");
    if (res.ok) {
      const profiles = await res.json();
      const timur = profiles.find((p) => p.name?.toLowerCase() === "timur") || profiles.find((p) => !p.is_self);
      if (timur) {
        const info = (timur.facts || []).map((f) => f.display_text);
        for (const s of timur.conversation_starters || []) {
          if (!info.includes(s) && info.length < 3) info.push(s);
        }
        person = {
          profile_id: timur.id,
          name: timur.name,
          relationship: timur.relationship,
          initials: timur.name.slice(0, 2).toUpperCase(),
          last_spoken_human: null,
          facts: info.slice(0, 3),
          photo_urls: (timur.photos || []).slice(0, 6).map((ph) => `http://localhost:8000${ph.url}`),
          expires_in_ms: 7000,
        };
      }
    }
  } catch {
    // Fallback to static Timur reminder if backend is offline.
  }

  const payload = await hydrateAvatars({
    type: "context_update",
    active_people: [],
    mentioned_people: [person],
    telemetry: {
      vision_latency_ms: 28,
      asr_latency_ms: 145,
      processing_mode: "100% LOCAL (REMINDER)",
      faces_detected: 1,
      self_filtered: false,
    },
  });

  reminderPreview = { person: payload.mentioned_people[0], untilMs: Date.now() + 7000 };
  if (mediaStream) return; // Live WS updates will render it near your active face within 125ms.

  sendToHud({
    type: "HUD_UPDATE",
    wsState: "Reminder Preview",
    payload,
  });
});

notificationBtn.addEventListener("click", async () => {
  let targetTabId = activeTabId;
  if (!targetTabId) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTabId = tab?.id ?? null;
    activeTabId = targetTabId;
  }
  if (!targetTabId) return;

  await chrome.scripting
    .executeScript({ target: { tabId: targetTabId }, files: ["hud.js"] })
    .catch(() => {});

  let notif = {
    id: `debug-notif-${Date.now()}`,
    kind: "birthday",
    title: "Timur's Birthday",
    message: "Timur has a birthday! Don't forget to congratulate him",
    expires_in_ms: 10000,
  };

  try {
    const res = await fetch("http://localhost:8000/api/calendar");
    if (res.ok) {
      const cal = await res.json();
      if (Array.isArray(cal.today_notifications) && cal.today_notifications.length > 0) {
        notif = { ...cal.today_notifications[0], id: `debug-${cal.today_notifications[0].id}-${Date.now()}`, expires_in_ms: 10000 };
      } else if (Array.isArray(cal.birthdays) && cal.birthdays.length > 0) {
        const b = cal.birthdays.find((x) => !x.is_self) || cal.birthdays[0];
        notif = {
          id: `debug-birthday-${b.profile_id}-${Date.now()}`,
          kind: "birthday",
          title: `${b.name}'s Birthday`,
          message: b.message,
          expires_in_ms: 10000,
        };
      }
    }
  } catch {
    // Fallback to sample Timur birthday notification if backend is offline.
  }

  sendToHud({
    type: "HUD_SHOW_NOTIFICATION",
    notifications: [notif],
  });
});

asrDebugBtn.addEventListener("click", async () => {
  let targetTabId = activeTabId;
  if (!targetTabId) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTabId = tab?.id ?? null;
    activeTabId = targetTabId;
  }
  if (!targetTabId) return;
  await chrome.scripting
    .executeScript({ target: { tabId: targetTabId }, files: ["hud.js"] })
    .catch(() => {});
  asrDebugVisible = !asrDebugVisible;
  asrDebugBtn.textContent = asrDebugVisible ? "Hide ASR Debug" : "Show ASR Debug";
  sendToHud({ type: "HUD_SET_ASR_DEBUG", enabled: asrDebugVisible });
});

previewBtn.addEventListener("click", async () => {
  let targetTabId = activeTabId;
  if (!targetTabId) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTabId = tab?.id ?? null;
    activeTabId = targetTabId;
  }
  if (!targetTabId) return;

  await chrome.scripting
    .executeScript({ target: { tabId: targetTabId }, files: ["hud.js"] })
    .catch(() => {});

  if (mediaStream) {
    sendToHud({ type: "HUD_SHOW_PROFILES" });
    return;
  }

  let avatarUrl = null;
  try {
    const res = await fetch("http://localhost:8000/api/profiles");
    if (res.ok) {
      const profiles = await res.json();
      const first = profiles.find((p) => !p.is_self && p.photos?.length);
      if (first) {
        avatarUrl = await resolveAvatarDataUrl(`http://localhost:8000${first.photos[0].url}`);
      }
    }
  } catch {
    // Fallback to initials if backend is offline.
  }

  sendToHud({
    type: "HUD_UPDATE",
    wsState: "Preview Profile",
    forceShowPill: true,
    payload: {
      type: "context_update",
      active_people: [
        {
          profile_id: "mockup-timur",
          name: "Timur",
          relationship: "Your Grandson",
          initials: "TM",
          avatar_url: avatarUrl,
          last_spoken_human: "3 days ago",
          conversation_starters: [],
          face_box: { x: 0.38, y: 0.24, w: 0.22, h: 0.34 },
          highlighted_facts: [],
        },
      ],
      telemetry: {
        vision_latency_ms: 28,
        asr_latency_ms: 145,
        processing_mode: "100% LOCAL (MOCKUP)",
        faces_detected: 2,
        self_filtered: true,
      },
    },
  });
});

randomFactBtn.addEventListener("click", async () => {
  let targetTabId = activeTabId;
  if (!targetTabId) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTabId = tab?.id ?? null;
    activeTabId = targetTabId;
  }
  if (!targetTabId) return;

  await chrome.scripting
    .executeScript({ target: { tabId: targetTabId }, files: ["hud.js"] })
    .catch(() => {});

  const fallbackProfiles = [
    {
      id: "mockup-timur",
      name: "Timur",
      relationship: "Friend of Jafar",
      facts: [
        { display_text: "Lives in Munich" },
        { display_text: "Has a girlfriend named Laura" },
        { display_text: "Has a peanut allergy" },
      ],
      photos: [],
    },
    {
      id: "mockup-jafar",
      name: "Jafar",
      relationship: "Your Grandson",
      facts: [
        { display_text: "Recently bought a new car" },
        { display_text: "Studying in Munich" },
      ],
      photos: [],
    },
  ];

  let profiles = fallbackProfiles;
  try {
    const res = await fetch("http://localhost:8000/api/profiles");
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) profiles = data;
    }
  } catch {
    // Fallback to static Timur/Jafar facts if backend is offline.
  }

  const profilesById = new Map(profiles.map((p) => [p.id, p]));
  factPreviewSeq += 1;
  factPreview = {
    seq: factPreviewSeq,
    profilesById,
    chosenByProfileId: new Map(),
    untilMs: Date.now() + 8000,
  };

  if (mediaStream) return; // Live WS updates will pick the fact for whichever person's face embedding is active.

  const withFacts = profiles.filter((p) => !p.is_self && Array.isArray(p.facts) && p.facts.length > 0);
  const chosenProfile = withFacts[Math.floor(Math.random() * withFacts.length)] || fallbackProfiles[0];
  const factText = chosenProfile.facts[Math.floor(Math.random() * chosenProfile.facts.length)].display_text;
  let avatarUrl = null;
  if (chosenProfile.photos?.length) {
    avatarUrl = await resolveAvatarDataUrl(`http://localhost:8000${chosenProfile.photos[0].url}`);
  }

  sendToHud({
    type: "HUD_UPDATE",
    wsState: "Random Fact Preview",
    payload: {
      type: "context_update",
      active_people: [
        {
          profile_id: chosenProfile.id,
          name: chosenProfile.name,
          relationship: chosenProfile.relationship || "",
          initials: (chosenProfile.name || "?").slice(0, 2).toUpperCase(),
          avatar_url: avatarUrl,
          last_spoken_human: null,
          conversation_starters: [],
          face_box: { x: 0.38, y: 0.24, w: 0.22, h: 0.34 },
          highlighted_facts: [
            {
              fact_id: `debug-fact-${factPreviewSeq}-${chosenProfile.id}`,
              display_text: factText,
              photo_url: null,
              expires_in_ms: 8000,
            },
          ],
        },
      ],
      telemetry: {
        vision_latency_ms: 28,
        asr_latency_ms: 145,
        processing_mode: "100% LOCAL (FACT DEBUG)",
        faces_detected: 1,
        self_filtered: false,
      },
    },
  });
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === "START_CAPTURE" && message.streamId) {
    startCapture(message.streamId, message.tabId);
  } else if (message?.type === "HUD_END_CALL") {
    endSession("hud-end-button");
  } else if (message?.type === "HUD_CALL_LEFT" && sender?.tab?.id === activeTabId) {
    endSession("call-left-screen");
  }
});

// Call tab closed: capture dies with it.
chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId !== activeTabId) return;
  endSession("tab-closed");
  activeTabId = null;
});

// Tab capture survives navigation, so leaving the meeting URL has to be detected here.
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId !== activeTabId || !sessionLive || !sessionUrl || !changeInfo.url) return;
  const now = callLocation(changeInfo.url);
  if (now !== sessionUrl) endSession("tab-navigated");
});

(async function init() {
  const { pendingCapture, captureError } = await chrome.storage.session.get([
    "pendingCapture",
    "captureError",
  ]);
  if (captureError) {
    setError(captureError);
    await chrome.storage.session.remove("captureError");
  }
  if (pendingCapture?.streamId) {
    await chrome.storage.session.remove("pendingCapture");
    await startCapture(pendingCapture.streamId, pendingCapture.tabId);
  }
})();
