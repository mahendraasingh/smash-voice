(function () {
  const { MSG } = globalThis.SmashVoiceConstants;
  const grantBtn = document.getElementById('grantBtn');
  const statusEl = document.getElementById('status');

  async function requestMic() {
    statusEl.textContent = 'Requesting microphone permission...';
    statusEl.className = 'status';

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) {
        track.stop();
      }

      statusEl.textContent = 'Microphone enabled! Returning to Smash Karts...';
      statusEl.className = 'status ok';
      chrome.runtime.sendMessage({ type: MSG.MIC_PERMISSION_GRANTED });

      setTimeout(() => {
        window.close();
      }, 900);
    } catch (err) {
      statusEl.textContent =
        'Permission denied. Click the lock/camera icon in the address bar to allow microphone access.';
      statusEl.className = 'status err';
      chrome.runtime.sendMessage({
        type: MSG.MIC_PERMISSION_DENIED,
        payload: { error: err?.message || 'Permission denied' },
      });
    }
  }

  grantBtn.addEventListener('click', requestMic);
})();

