(function () {
  const { MSG, UI_STATES } = globalThis.SmashVoiceConstants;
  const parseRoomCode = globalThis.SmashVoiceParseRoomCode;

  const els = {
    statusPill: document.getElementById('statusPill'),
    statusText: document.getElementById('statusText'),
    alertBanner: document.getElementById('alertBanner'),
    micPermissionCard: document.getElementById('micPermissionCard'),
    grantMicBtn: document.getElementById('grantMicBtn'),
    detectionModeBadge: document.getElementById('detectionModeBadge'),
    gameDetectionValue: document.getElementById('gameDetectionValue'),
    roomCodeValue: document.getElementById('roomCodeValue'),
    manualRoomSection: document.getElementById('manualRoomSection'),
    fallbackNotice: document.getElementById('fallbackNotice'),
    manualJoinForm: document.getElementById('manualJoinForm'),
    roomCodeInput: document.getElementById('roomCodeInput'),
    joinBtn: document.getElementById('joinBtn'),
    participantCount: document.getElementById('participantCount'),
    participantsList: document.getElementById('participantsList'),
    muteBtn: document.getElementById('muteBtn'),
    muteIcon: document.getElementById('muteIcon'),
    muteLabel: document.getElementById('muteLabel'),
    pttToggleBtn: document.getElementById('pttToggleBtn'),
    pttLabel: document.getElementById('pttLabel'),
    pttHint: document.getElementById('pttHint'),
    pttHoldBtn: document.getElementById('pttHoldBtn'),
    disconnectBtn: document.getElementById('disconnectBtn'),
    volumeSlider: document.getElementById('volumeSlider'),
    volumeValue: document.getElementById('volumeValue'),
    displayNameInput: document.getElementById('displayNameInput'),
    saveNameBtn: document.getElementById('saveNameBtn'),
    backendUrlInput: document.getElementById('backendUrlInput'),
    saveBackendBtn: document.getElementById('saveBackendBtn'),
  };

  let currentState = null;

  const STATUS_META = {
    [UI_STATES.GAME_NOT_DETECTED]: { label: 'Open Smash Karts', cls: 'status-idle' },
    [UI_STATES.WAITING_FOR_MATCH]: { label: 'Waiting for Match', cls: 'status-idle' },
    [UI_STATES.DETECTING_ROOM]: { label: 'Detecting Room', cls: 'status-connecting' },
    [UI_STATES.ROOM_DETECTED]: { label: 'Room Detected', cls: 'status-connecting' },
    [UI_STATES.CONNECTING_VOICE]: { label: 'Connecting...', cls: 'status-connecting' },
    [UI_STATES.VOICE_CONNECTED]: { label: 'Voice Connected', cls: 'status-connected' },
    [UI_STATES.MIC_PERMISSION_REQUIRED]: { label: 'Mic Required', cls: 'status-warning' },
    [UI_STATES.AUTO_DETECTION_UNAVAILABLE]: { label: 'Manual Code', cls: 'status-warning' },
    [UI_STATES.NETWORK_DISCONNECTED]: { label: 'Disconnected', cls: 'status-error' },
    [UI_STATES.RECONNECTING]: { label: 'Reconnecting...', cls: 'status-connecting' },
    [UI_STATES.MANUALLY_DISCONNECTED]: { label: 'Voice Left', cls: 'status-idle' },
  };

  function renderParticipants(participants) {
    els.participantsList.innerHTML = '';
    const count = participants.length;
    els.participantCount.textContent = `${count} ${count === 1 ? 'player' : 'players'}`;

    if (count === 0) {
      const li = document.createElement('li');
      li.className = 'empty-state';
      li.textContent =
        currentState?.uiState === UI_STATES.VOICE_CONNECTED
          ? 'Waiting for other players with the same room code...'
          : 'Join a private match room to talk with players.';
      els.participantsList.appendChild(li);
      return;
    }

    for (const p of participants) {
      const li = document.createElement('li');
      li.className = `participant-item${p.isSpeaking ? ' speaking' : ''}`;

      const left = document.createElement('div');
      left.className = 'participant-left';

      const avatar = document.createElement('div');
      avatar.className = 'avatar';
      avatar.textContent = (p.name || 'P').slice(0, 2).toUpperCase();

      const nameEl = document.createElement('span');
      nameEl.className = 'participant-name';
      nameEl.textContent = p.isLocal ? `${p.name} (You)` : p.name;

      left.appendChild(avatar);
      left.appendChild(nameEl);

      const statusEl = document.createElement('span');
      statusEl.className = 'participant-status';
      if (p.isMuted) {
        statusEl.textContent = '🔇 Muted';
      } else if (p.isSpeaking) {
        statusEl.textContent = '🔊 Speaking';
      } else {
        statusEl.textContent = '🎙️ Ready';
      }

      li.appendChild(left);
      li.appendChild(statusEl);
      els.participantsList.appendChild(li);
    }
  }

  function render(state) {
    if (!state) return;
    currentState = state;

    const meta = STATUS_META[state.uiState] || { label: 'Ready', cls: 'status-idle' };
    els.statusPill.className = `status-pill ${meta.cls}`;
    els.statusText.textContent = meta.label;

    if (state.error) {
      els.alertBanner.textContent = state.error;
      els.alertBanner.classList.remove('hidden');
    } else {
      els.alertBanner.classList.add('hidden');
    }

    els.micPermissionCard.classList.toggle(
      'hidden',
      state.uiState !== UI_STATES.MIC_PERMISSION_REQUIRED
    );

    els.gameDetectionValue.textContent = state.gameDetected
      ? state.canvasPresent
        ? 'Active (WebGL)'
        : 'Tab Open'
      : 'Not Detected';

    els.roomCodeValue.textContent = state.roomCode || '—';

    if (state.detectionMode === 'automatic') {
      els.detectionModeBadge.textContent = 'Automatic';
      els.detectionModeBadge.className = 'badge badge-green';
    } else if (state.detectionMode === 'manual') {
      els.detectionModeBadge.textContent = 'Manual';
      els.detectionModeBadge.className = 'badge badge-blue';
    } else {
      els.detectionModeBadge.textContent = 'Unavailable';
      els.detectionModeBadge.className = 'badge badge-muted';
    }

    const isConnected = state.uiState === UI_STATES.VOICE_CONNECTED;
    const isConnecting =
      state.uiState === UI_STATES.CONNECTING_VOICE ||
      state.uiState === UI_STATES.RECONNECTING;

    els.joinBtn.disabled = isConnecting;
    els.joinBtn.textContent = isConnected ? 'Switch' : 'Connect';

    els.muteBtn.disabled = !isConnected;
    els.disconnectBtn.disabled = !isConnected && !isConnecting;

    els.muteBtn.classList.toggle('is-muted', Boolean(state.muted));
    els.muteIcon.textContent = state.muted ? '🔇' : '🎙️';
    els.muteLabel.textContent = state.muted ? 'Unmute' : 'Mute';

    els.pttToggleBtn.classList.toggle('is-active', Boolean(state.pushToTalk));
    els.pttLabel.textContent = state.pushToTalk ? 'PTT: On' : 'PTT: Off';
    els.pttHint.classList.toggle('hidden', !state.pushToTalk || !isConnected);
