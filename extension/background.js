const CONFIG_URL = "http://localhost:8000/api/config";
const OFFSCREEN_PATH = "offscreen.html";

// Mirror of persisted session debugMode so chrome.sidePanel.open() can be invoked
// synchronously inside chrome.action.onClicked when the backend runs with --debug.
let cachedDebugMode = false;

function callLocation(url) {
  try {
    const u = new URL(url);
    return u.origin + u.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

async function refreshDebugMode() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 800);
  try {
    const res = await fetch(CONFIG_URL, { cache: "no-store", signal: controller.signal });
    if (res.ok) {
      const data = await res.json();
      const debug = Boolean(data?.debug);
      cachedDebugMode = debug;
      await chrome.storage.session.set({ debugMode: debug });
      return debug;
    }
  } catch {
    // Backend unreachable; keep default (clean mode) unless stored otherwise.
  } finally {
    clearTimeout(timer);
  }
  const { debugMode = false } = await chrome.storage.session.get("debugMode");
  cachedDebugMode = Boolean(debugMode);
  return cachedDebugMode;
}

async function hydrateDebugCache() {
  const { debugMode = false } = await chrome.storage.session.get("debugMode");
  cachedDebugMode = Boolean(debugMode);
  await refreshDebugMode();
}

async function hasOffscreenDocument() {
  if (typeof chrome.runtime.getContexts === "function") {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ["USER_MEDIA", "AUDIO_PLAYBACK"],
    justification: "Capture call tab video and audio locally without opening the debug side panel.",
  });
}

async function closeOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    await chrome.offscreen.closeDocument().catch(() => {});
  }
}

async function endOffscreenSession(reason) {
  const { offscreenSession } = await chrome.storage.session.get("offscreenSession");
  if (!offscreenSession?.active) return;
  await chrome.storage.session.set({ offscreenSession: { active: false, tabId: null, sessionUrl: null } });
  await chrome.action.setBadgeText({ text: "" });
  await chrome.runtime.sendMessage({
    type: "OFFSCREEN_END_SESSION",
    reason,
    notifyBackend: true,
  }).catch(() => {});
  await closeOffscreenDocument();
}

// Keep debug mode fresh before the user clicks the toolbar icon.
hydrateDebugCache();
chrome.runtime.onInstalled.addListener(() => { hydrateDebugCache(); });
chrome.runtime.onStartup.addListener(() => { hydrateDebugCache(); });
chrome.tabs.onActivated.addListener(() => { refreshDebugMode(); });
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) refreshDebugMode();
});

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id || !tab?.windowId) return;

  // Must be called synchronously before any await when opening the debug side panel.
  const openPanelPromise = cachedDebugMode
    ? chrome.sidePanel.open({ windowId: tab.windowId })
    : null;

  const { captureLock = false, offscreenSession } = await chrome.storage.session.get([
    "captureLock",
    "offscreenSession",
  ]);
  if (captureLock) return;
  await chrome.storage.session.set({ captureLock: true });

  try {
    const isDebug = await refreshDebugMode();

    if (isDebug) {
      // Debug mode: open side panel console (if SW was cold on first click, cachedDebugMode is now true for next click).
      await endOffscreenSession("switched-to-debug");
      const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
      if (openPanelPromise) {
        await openPanelPromise.catch(() => {});
      } else {
        // Fallback when SW woke up cold before debug flag was cached: still capture invisibly so click works.
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["hud.js"] }).catch(() => {});
        await ensureOffscreenDocument();
        await chrome.storage.session.set({
          offscreenSession: { active: true, tabId: tab.id, sessionUrl: callLocation(tab.url) },
        });
        await chrome.action.setBadgeText({ text: "ON" });
        await chrome.action.setBadgeBackgroundColor({ color: "#22c55e" });
        await chrome.runtime.sendMessage({
          type: "OFFSCREEN_START_CAPTURE",
          tabId: tab.id,
          streamId,
        });
        return;
      }

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["hud.js"],
      }).catch((err) => console.warn("HUD injection skipped:", err));

      const payload = {
        tabId: tab.id,
        streamId,
        requestedAt: Date.now(),
      };
      await chrome.storage.session.set({ pendingCapture: payload });
      await chrome.runtime.sendMessage({ type: "START_CAPTURE", ...payload }).catch(() => {});
      return;
    }

    // Clean mode (default): no side panel on the right. Clicking while active stops the session cleanly.
    if (offscreenSession?.active && offscreenSession.tabId === tab.id) {
      await endOffscreenSession("action-toggle-stop");
      return;
    }
    if (offscreenSession?.active) {
      await endOffscreenSession("switched-tab");
    }

    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["hud.js"],
    }).catch((err) => console.warn("HUD injection skipped:", err));

    await ensureOffscreenDocument();
    await chrome.storage.session.set({
      offscreenSession: { active: true, tabId: tab.id, sessionUrl: callLocation(tab.url) },
    });
    await chrome.action.setBadgeText({ text: "ON" });
    await chrome.action.setBadgeBackgroundColor({ color: "#22c55e" });
    await chrome.runtime.sendMessage({
      type: "OFFSCREEN_START_CAPTURE",
      tabId: tab.id,
      streamId,
    });
  } catch (err) {
    if (openPanelPromise) await openPanelPromise.catch(() => {});
    console.error("Failed to initialize tabCapture:", err);
    await chrome.storage.session.set({
      captureError: err?.message || "Failed to capture tab.",
    });
  } finally {
    await chrome.storage.session.set({ captureLock: false });
  }
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type === "OFFSCREEN_TO_HUD" && message.tabId && message.hudMessage) {
    chrome.tabs.sendMessage(message.tabId, message.hudMessage).catch(() => {});
  } else if (message?.type === "OFFSCREEN_SESSION_ENDED") {
    (async () => {
      await chrome.storage.session.set({ offscreenSession: { active: false, tabId: null, sessionUrl: null } });
      await chrome.action.setBadgeText({ text: "" });
      await closeOffscreenDocument();
    })();
  } else if (message?.type === "HUD_END_CALL") {
    endOffscreenSession("hud-end-button");
  } else if (message?.type === "HUD_CALL_LEFT") {
    (async () => {
      const { offscreenSession } = await chrome.storage.session.get("offscreenSession");
      if (offscreenSession?.active && sender?.tab?.id === offscreenSession.tabId) {
        await endOffscreenSession("call-left-screen");
      }
    })();
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { offscreenSession } = await chrome.storage.session.get("offscreenSession");
  if (offscreenSession?.active && offscreenSession.tabId === tabId) {
    await endOffscreenSession("tab-closed");
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  if (!changeInfo.url) return;
  const { offscreenSession } = await chrome.storage.session.get("offscreenSession");
  if (!offscreenSession?.active || offscreenSession.tabId !== tabId || !offscreenSession.sessionUrl) return;
  if (callLocation(changeInfo.url) !== offscreenSession.sessionUrl) {
    await endOffscreenSession("tab-navigated");
  }
});
