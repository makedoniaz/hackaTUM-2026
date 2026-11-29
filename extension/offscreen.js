const WS_URL = "ws://localhost:8000/ws/session";
const FRAME_INTERVAL_MS = 125; // ~8 FPS; backend latest-frame-wins prevents lag
const MAX_VIDEO_WIDTH = 960;
const JPEG_QUALITY = 0.7;
const MAX_VIDEO_B64_CHARS = 1_500_000;
const MAX_AUDIO_B64_CHARS = 350_000;

const videoEl = document.getElementById("capture-video");
const canvas = document.createElement("canvas");
const ctx = canvas.getContext("2d");

let activeTabId = null;
let mediaStream = null;
let audioCtx = null;
let workletNode = null;
let frameTimer = null;
let ws = null;
let lastStreamId = null;
let sessionLive = false;
const avatarCache = new Map();

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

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

function sendToHud(hudMessage) {
  if (!activeTabId) return;
  chrome.runtime.sendMessage({
    type: "OFFSCREEN_TO_HUD",
    tabId: activeTabId,
    hudMessage,
  }).catch(() => {});
}

function sendJson(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function connectWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const socket = new WebSocket(WS_URL);
  ws = socket;
  const isCurrent = () => socket === ws && sessionLive;

  socket.addEventListener("open", () => {
    if (!isCurrent()) return;
    sendToHud({ type: "HUD_SHOW", wsState: "Connected" });
  });

  socket.addEventListener("message", async (event) => {
    if (!isCurrent()) return;
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === "session_ended") {
        await endSession("backend", { notifyBackend: false });
      } else if (msg.type === "context_update") {
        await hydrateAvatars(msg);
        if (!isCurrent()) return;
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
    sendToHud({ type: "HUD_UPDATE", payload: null, wsState: "Disconnected" });
  });

  socket.addEventListener("error", () => {
    if (!isCurrent()) return;
    sendToHud({ type: "HUD_UPDATE", payload: null, wsState: "Unavailable" });
  });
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

  sendJson({
    type: "video_frame",
    timestamp_ms: Date.now(),
    data_b64: dataB64,
  });
}

async function stopCapture() {
  sessionLive = false;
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
}

async function endSession(reason, { notifyBackend = true } = {}) {
  if (!sessionLive) return;
  sessionLive = false;
  const tabId = activeTabId;
  if (notifyBackend) {
    sendJson({ type: "end_session" });
    await new Promise((r) => setTimeout(r, 60));
  }
  sendToHud({ type: "HUD_HIDE" });
  await stopCapture();
  activeTabId = null;
  lastStreamId = null;
  chrome.runtime.sendMessage({
    type: "OFFSCREEN_SESSION_ENDED",
    tabId,
    reason,
  }).catch(() => {});
}

async function startCapture(streamId, tabId) {
  if (!streamId || streamId === lastStreamId) return;
  lastStreamId = streamId;
  await stopCapture();
  activeTabId = tabId;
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

    // Keep captured tab audio audible to the user while streaming 16kHz PCM to ASR.
    audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(mediaStream);
    source.connect(audioCtx.destination);

    try {
      await audioCtx.audioWorklet.addModule(chrome.runtime.getURL("pcm-worklet.js"));
      workletNode = new AudioWorkletNode(audioCtx, "pcm-16k-processor");
      workletNode.port.onmessage = (event) => {
        const dataB64 = arrayBufferToBase64(event.data);
        if (dataB64.length > MAX_AUDIO_B64_CHARS) return;
        sendJson({
          type: "audio_chunk",
          timestamp_ms: Date.now(),
          sample_rate: 16000,
          data_b64: dataB64,
        });
      };
      source.connect(workletNode);
    } catch (workletErr) {
      console.warn("AudioWorklet unavailable in offscreen capture:", workletErr);
    }

    mediaStream.getTracks().forEach((track) => {
      track.addEventListener("ended", () => {
        endSession("track-ended");
      });
    });

    videoEl.srcObject = mediaStream;
    try {
      await videoEl.play();
    } catch (playErr) {
      if (playErr?.name !== "AbortError") throw playErr;
    }

    sessionLive = true;
    connectWebSocket();
    frameTimer = setInterval(captureAndSendFrame, FRAME_INTERVAL_MS);
  } catch (err) {
    console.error("Offscreen capture failed:", err);
    await stopCapture();
    activeTabId = null;
    lastStreamId = null;
    chrome.runtime.sendMessage({
      type: "OFFSCREEN_SESSION_ENDED",
      tabId,
      reason: "capture-error",
    }).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "OFFSCREEN_START_CAPTURE" && message.streamId) {
    startCapture(message.streamId, message.tabId).then(() => sendResponse({ ok: true }));
    return true;
  } else if (message?.type === "OFFSCREEN_END_SESSION") {
    endSession(message.reason || "external", { notifyBackend: message.notifyBackend !== false })
      .then(() => sendResponse({ ok: true }));
    return true;
  }
});
