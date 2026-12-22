(function () {
  const { MSG } = globalThis.SmashVoiceConstants;
  const Detector = globalThis.SmashVoiceRoomDetector;

  if (!Detector || !MSG) return;

  const detector = new Detector();
  let lastSerialized = '';
  let reportTimer = null;

  function reportDetection(force = false) {
    const result = detector.detect();
    const serialized = JSON.stringify(result);
    if (!force && serialized === lastSerialized) return;
    lastSerialized = serialized;

    chrome.runtime.sendMessage(
      {
        type: MSG.GAME_STATUS_UPDATE,
        payload: {
          ...result,
          pageUrl: window.location.href,
          timestamp: Date.now(),
        },
      },
      () => {
        // Ignore errors when background worker is waking up or tab is closing
        void chrome.runtime.lastError;
      }
    );
  }

  function scheduleReport(delayMs = 250) {
    if (reportTimer) clearTimeout(reportTimer);
    reportTimer = setTimeout(() => {
      reportTimer = null;
      reportDetection(false);
    }, delayMs);
  }

  // Initial detection
  reportDetection(true);

  // Watch for Unity WebGL canvas mounting or URL changes
  const observer = new MutationObserver(() => {
    scheduleReport(300);
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  window.addEventListener('hashchange', () => reportDetection(true));
  window.addEventListener('popstate', () => reportDetection(true));

  window.addEventListener('pagehide', () => {
    chrome.runtime.sendMessage({ type: MSG.GAME_TAB_UNLOADING }, () => {
      void chrome.runtime.lastError;
    });
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'PING_GAME_TAB') {
      sendResponse(detector.detect());
    }
  });
})();

