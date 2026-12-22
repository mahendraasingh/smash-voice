(function () {
  const { MSG } = globalThis.SmashVoiceConstants;
  const audioContainer = document.getElementById('audioContainer');

  let activeGeneration = 0;
  let socket = null;
  let localStream = null;
  let localClientId = null;
  let localDisplayName = 'Player';
  let activeVoiceRoomId = null;
  let iceConfig = [{ urls: 'stun:stun.l.google.com:19302' }];
  let currentVolume = 1.0;
  let currentMuted = false;
  let localSpeaking = false;

  let audioCtx = null;
  let speakingTimer = null;

  /** @type {Map<string, { pc: RTCPeerConnection, displayName: string, muted: boolean, speaking: boolean, audioEl: HTMLAudioElement|null }>} */
  const peers = new Map();

  function serializeParticipants() {
    if (!activeVoiceRoomId) return [];

    const list = [
      {
        identity: localClientId,
        name: localDisplayName,
        isLocal: true,
        isSpeaking: localSpeaking && !currentMuted,
        isMuted: currentMuted,
        connectionQuality: 'good',
      },
    ];

    for (const [peerId, peer] of peers.entries()) {
      list.push({
        identity: peerId,
        name: peer.displayName || 'Player',
        isLocal: false,
        isSpeaking: Boolean(peer.speaking) && !peer.muted,
        isMuted: Boolean(peer.muted),
        connectionQuality: peer.pc?.connectionState === 'connected' ? 'good' : 'connecting',
      });
    }

    return list;
  }

  function reportState(status, extra = {}) {
    chrome.runtime.sendMessage(
      {
        type: MSG.OFFSCREEN_STATE_CHANGED,
        payload: {
          generation: activeGeneration,
          status,
          participants: serializeParticipants(),
          ...extra,
        },
      },
      () => void chrome.runtime.lastError
    );
  }

  function startSpeakingMonitor(stream) {
    stopSpeakingMonitor();
    try {
      audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      speakingTimer = setInterval(() => {
        if (currentMuted) {
          if (localSpeaking) {
            localSpeaking = false;
            socket?.emit('rtc:speaking', { speaking: false });
            reportState('connected');
          }
          return;
        }

        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / data.length;
        const isNowSpeaking = avg > 14;

        if (isNowSpeaking !== localSpeaking) {
          localSpeaking = isNowSpeaking;
          socket?.emit('rtc:speaking', { speaking: localSpeaking });
          reportState('connected');
        }
      }, 180);
    } catch (_) {
      // Speaking detection is optional; ignore if AudioContext fails
    }
  }

  function stopSpeakingMonitor() {
    if (speakingTimer) {
      clearInterval(speakingTimer);
      speakingTimer = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    localSpeaking = false;
  }

  function removePeer(peerId) {
    const peer = peers.get(peerId);
    if (!peer) return;
    try {
      peer.pc.close();
    } catch (_) {}
    if (peer.audioEl) {
      peer.audioEl.pause();
      peer.audioEl.srcObject = null;
      peer.audioEl.remove();
    }
    peers.delete(peerId);
  }

  function createPeerConnection(peerId, displayName = 'Player', muted = false) {
    if (peers.has(peerId)) {
      return peers.get(peerId);
    }

    const pc = new RTCPeerConnection({ iceServers: iceConfig });
    const entry = {
      pc,
      displayName,
      muted,
      speaking: false,
      audioEl: null,
    };
    peers.set(peerId, entry);

    if (localStream) {
      for (const track of localStream.getAudioTracks()) {
        pc.addTrack(track, localStream);
      }
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && socket) {
        socket.emit('rtc:ice-candidate', {
          to: peerId,
          candidate: event.candidate,
        });
      }
    };

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (!remoteStream) return;
      if (!entry.audioEl) {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.volume = currentVolume;
        audio.srcObject = remoteStream;
        audioContainer.appendChild(audio);
        entry.audioEl = audio;
      } else {
        entry.audioEl.srcObject = remoteStream;
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        removePeer(peerId);
      }
      reportState('connected');
    };
