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
      pendingCandidates: [],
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
      const remoteStream =
        (event.streams && event.streams[0]) || new MediaStream([event.track]);
      if (!entry.audioEl) {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.playsInline = true;
        audio.volume = currentVolume;
        audio.srcObject = remoteStream;
        audioContainer.appendChild(audio);
        audio.play().catch(() => {});
        entry.audioEl = audio;
      } else {
        entry.audioEl.srcObject = remoteStream;
        entry.audioEl.play().catch(() => {});
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        pc.restartIce();
      }
      reportState('connected');
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        removePeer(peerId);
      }
      reportState('connected');
    };

    return entry;
  }

  async function disconnectCurrentSession() {
    stopSpeakingMonitor();

    for (const peerId of Array.from(peers.keys())) {
      removePeer(peerId);
    }

    if (socket) {
      try {
        socket.emit('rtc:leave');
        socket.disconnect();
      } catch (_) {}
      socket = null;
    }

    if (localStream) {
      for (const track of localStream.getTracks()) {
        track.stop();
      }
      localStream = null;
    }

    while (audioContainer.firstChild) {
      audioContainer.removeChild(audioContainer.firstChild);
    }

    activeVoiceRoomId = null;
  }

  async function connectP2P({
    generation,
    backendUrl,
    clientId,
    displayName,
    voiceRoomId,
    iceServers,
    muted,
    volume,
  }) {
    activeGeneration = generation;
    currentMuted = Boolean(muted);
    currentVolume = typeof volume === 'number' ? volume : 1.0;

    await disconnectCurrentSession();
    if (generation !== activeGeneration) return;

    localClientId = clientId;
    localDisplayName = displayName || 'Player';
    activeVoiceRoomId = voiceRoomId;
    if (Array.isArray(iceServers) && iceServers.length > 0) {
      iceConfig = iceServers;
    }

    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (micErr) {
      const msg = micErr?.message || '';
      const isPermissionErr =
        micErr?.name === 'NotAllowedError' ||
        micErr?.name === 'PermissionDeniedError' ||
        msg.toLowerCase().includes('permission');

      if (isPermissionErr) {
        reportState('mic_permission_required', {
          error: 'Microphone permission is required to speak in voice chat.',
        });
        return;
      }

      reportState('error', { error: msg || 'Unable to access microphone.' });
      return;
    }

    if (generation !== activeGeneration) {
      await disconnectCurrentSession();
      return;
    }

    for (const track of localStream.getAudioTracks()) {
      track.enabled = !currentMuted;
    }

    startSpeakingMonitor(localStream);

    socket = globalThis.io(backendUrl, {
      auth: { clientId: localClientId, displayName: localDisplayName },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 10,
    });

    socket.on('connect', () => {
      if (generation !== activeGeneration) return;
      socket.emit('rtc:join', { voiceRoomId: activeVoiceRoomId });
      socket.emit('rtc:mute', { muted: currentMuted });
      reportState('connected');
    });

    socket.on('disconnect', () => {
      if (generation !== activeGeneration || !activeVoiceRoomId) return;
      reportState('reconnecting');
    });

    socket.on('connect_error', (err) => {
      if (generation !== activeGeneration) return;
      reportState('error', { error: err?.message || 'Signaling server unreachable.' });
    });

    socket.on('rtc:peers', async ({ peers: existingPeers }) => {
      if (generation !== activeGeneration || !Array.isArray(existingPeers)) return;
      for (const peerInfo of existingPeers) {
        const entry = createPeerConnection(
          peerInfo.clientId,
          peerInfo.displayName,
          peerInfo.muted
        );
        const offer = await entry.pc.createOffer();
        await entry.pc.setLocalDescription(offer);
        socket.emit('rtc:offer', {
          to: peerInfo.clientId,
          sdp: entry.pc.localDescription,
        });
      }
      reportState('connected');
    });

    socket.on('rtc:peer-joined', ({ clientId: peerId, displayName: peerName, muted: peerMuted }) => {
      if (generation !== activeGeneration || peerId === localClientId) return;
      createPeerConnection(peerId, peerName, peerMuted);
      reportState('connected');
    });

    socket.on('rtc:offer', async ({ from, fromName, sdp }) => {
      if (generation !== activeGeneration) return;
      const entry = createPeerConnection(from, fromName, false);
      await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      for (const c of entry.pendingCandidates) {
        try {
          await entry.pc.addIceCandidate(new RTCIceCandidate(c));
        } catch (_) {}
      }
      entry.pendingCandidates = [];
      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      socket.emit('rtc:answer', {
        to: from,
        sdp: entry.pc.localDescription,
      });
      reportState('connected');
    });

    socket.on('rtc:answer', async ({ from, sdp }) => {
      const entry = peers.get(from);
      if (!entry) return;
      await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      for (const c of entry.pendingCandidates) {
        try {
          await entry.pc.addIceCandidate(new RTCIceCandidate(c));
        } catch (_) {}
      }
      entry.pendingCandidates = [];
    });

    socket.on('rtc:ice-candidate', async ({ from, candidate }) => {
      const entry = peers.get(from);
      if (!entry || !candidate) return;
      if (!entry.pc.remoteDescription) {
        entry.pendingCandidates.push(candidate);
        return;
      }
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (_) {}
    });

    socket.on('rtc:peer-mute', ({ clientId: peerId, muted: peerMuted }) => {
      const entry = peers.get(peerId);
      if (entry) {
        entry.muted = Boolean(peerMuted);
        reportState('connected');
      }
    });

    socket.on('rtc:peer-speaking', ({ clientId: peerId, speaking }) => {
      const entry = peers.get(peerId);
      if (entry) {
        entry.speaking = Boolean(speaking);
        reportState('connected');
      }
    });

    socket.on('rtc:peer-left', ({ clientId: peerId }) => {
      removePeer(peerId);
      reportState('connected');
    });
  }

  chrome.runtime.onMessage.addListener((message) => {
    const type = message?.type;

    if (type === MSG.OFFSCREEN_CONNECT) {
      connectP2P(message.payload || {});
    } else if (type === MSG.OFFSCREEN_DISCONNECT) {
      activeGeneration += 1;
      disconnectCurrentSession();
    } else if (type === MSG.OFFSCREEN_SET_MUTED) {
      currentMuted = Boolean(message.payload?.muted);
      if (localStream) {
        for (const track of localStream.getAudioTracks()) {
          track.enabled = !currentMuted;
        }
      }
      socket?.emit('rtc:mute', { muted: currentMuted });
      reportState('connected');
    } else if (type === MSG.OFFSCREEN_SET_VOLUME) {
      currentVolume = Math.max(0, Math.min(1, Number(message.payload?.volume ?? 1)));
      for (const peer of peers.values()) {
        if (peer.audioEl) {
          peer.audioEl.volume = currentVolume;
        }
      }
    }
  });
})();
