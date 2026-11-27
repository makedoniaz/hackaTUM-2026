chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id || !tab?.windowId) return;

  // Must be called synchronously inside onClicked before any await to preserve the user gesture.
  const openPanelPromise = chrome.sidePanel.open({ windowId: tab.windowId });

  try {
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    await openPanelPromise;

    // Inject the Shadow DOM Liquid Glass HUD into the active call tab.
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

    // Notify side panel if it is already open and listening.
    chrome.runtime.sendMessage({ type: "START_CAPTURE", ...payload }).catch(() => {});
  } catch (err) {
    await openPanelPromise.catch(() => {});
    console.error("Failed to initialize tabCapture:", err);
    await chrome.storage.session.set({
      captureError: err?.message || "Failed to capture tab.",
    });
  }
});
