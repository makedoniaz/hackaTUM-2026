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
  if (!Array.isArray(msg?.active_people)) return msg;
  await Promise.all(
    msg.active_people.map(async (p) => {
      if (p.avatar_url) {
        p.avatar_url = await resolveAvatarDataUrl(p.avatar_url);
      }
    })
  );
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
  ws = new WebSocket(WS_URL);

  ws.addEventListener("open", () => {
    wsStatusEl.textContent = "Connected";
    reconnectBtn.hidden = true;
    sendToHud({ type: "HUD_SHOW", wsState: "Connected" });
  });

  ws.addEventListener("message", async (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === "context_update") {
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
        sendToHud({ type: "HUD_UPDATE", payload: msg, wsState: "Connected" });
      } else if (msg.type === "error") {
        console.warn("Backend WS error:", msg);
      }
    } catch {
      // Ignore malformed server message.
    }
  });

  ws.addEventListener("close", () => {
    wsStatusEl.textContent = "Disconnected";
    sendToHud({ type: "HUD_UPDATE", payload: null, wsState: "Disconnected" });
    if (mediaStream) reconnectBtn.hidden = false;
  });

  ws.addEventListener("error", () => {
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
  await stopCapture(false);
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

    videoEl.srcObject = mediaStream;
    try {
      await videoEl.play();
    } catch (playErr) {
      if (playErr?.name !== "AbortError") throw playErr;
    }

    connectWebSocket();
    frameTimer = setInterval(captureAndSendFrame, FRAME_INTERVAL_MS);

    captureBadge.textContent = "Capturing";
    captureBadge.className = "badge badge-live";
    endBtn.disabled = false;
  } catch (err) {
    setError(err?.message || "Failed to start tab capture.");
    await stopCapture(false);
  }
}

async function stopCapture(sendEndSession = true) {
  if (frameTimer) {
    clearInterval(frameTimer);
    frameTimer = null;
  }

  if (sendEndSession) {
    sendJson({ type: "end_session" });
    sendToHud({ type: "HUD_HIDE" });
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
  stopCapture(true);
});

reconnectBtn.addEventListener("click", () => {
  connectWebSocket();
});

newSessionBtn.addEventListener("click", async () => {
  let targetTabId = activeTabId;
  if (!targetTabId) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTabId = tab?.id ?? null;
    activeTabId = targetTabId;
  }
  if (!targetTabId) return;
  sendToHud({ type: "HUD_RESET_SESSION" });
});

let asrDebugVisible = false;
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

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "START_CAPTURE" && message.streamId) {
    startCapture(message.streamId, message.tabId);
  } else if (message?.type === "HUD_END_CALL") {
    stopCapture(true);
  }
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
