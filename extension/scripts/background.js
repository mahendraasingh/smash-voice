importScripts('messaging.js');

const { MSG, UI_STATES, DEFAULT_BACKEND_URL } = globalThis.SmashVoiceConstants;

const OFFSCREEN_PATH = 'audio/offscreen.html';
const PERMISSION_PATH = 'audio/permission.html';

/** @type {Map<number, object>} */
const tabSessions = new Map();

const state = {
  clientId: null,
  displayName: 'Player',
  backendUrl: DEFAULT_BACKEND_URL,
  muted: false,
  volume: 1.0,
  pushToTalk: false,
  micPermission: 'unknown', // 'unknown' | 'granted' | 'denied'

  voice: {
    generation: 0,
    activeTabId: null,
    roomCode: null,
    detectionMode: 'unavailable', // 'automatic' | 'manual' | 'unavailable'
    voiceRoomId: null,
    uiState: UI_STATES.GAME_NOT_DETECTED,
    participants: [],
    error: null,
    manuallyDisconnected: false,
  },
};

const initPromise = loadPersistedSettings();

async function loadPersistedSettings() {
  const stored = await chrome.storage.local.get([
    'clientId',
    'displayName',
    'backendUrl',
    'volume',
    'pushToTalk',
    'micPermission',
  ]);

  if (!stored.clientId) {
    stored.clientId = 'sv_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
    await chrome.storage.local.set({ clientId: stored.clientId });
  }

  state.clientId = stored.clientId;
  state.displayName =
    stored.displayName || `Player-${stored.clientId.slice(-4).toUpperCase()}`;
  state.backendUrl = stored.backendUrl || DEFAULT_BACKEND_URL;
  state.volume = typeof stored.volume === 'number' ? stored.volume : 1.0;
  state.pushToTalk = Boolean(stored.pushToTalk);
  state.micPermission = stored.micPermission || 'unknown';
}

function getPreferredGameTab() {
  for (const [tabId, session] of tabSessions.entries()) {
    if (session.onSmashKarts) {
      return { tabId, session };
    }
  }
  return null;
}

function computeIdleUiState() {
  const gameTab = getPreferredGameTab();
  if (!gameTab) {
    return UI_STATES.GAME_NOT_DETECTED;
  }
  if (state.voice.manuallyDisconnected) {
    return UI_STATES.MANUALLY_DISCONNECTED;
  }
  if (gameTab.session.detectionMode === 'unavailable') {
    return gameTab.session.canvasPresent
      ? UI_STATES.AUTO_DETECTION_UNAVAILABLE
      : UI_STATES.WAITING_FOR_MATCH;
  }
  return UI_STATES.WAITING_FOR_MATCH;
}

function buildPublicState() {
  const activeTabSession =
    (state.voice.activeTabId && tabSessions.get(state.voice.activeTabId)) ||
    getPreferredGameTab()?.session ||
    null;

  return {
    clientId: state.clientId,
    displayName: state.displayName,
    backendUrl: state.backendUrl,
    muted: state.muted,
    volume: state.volume,
    pushToTalk: state.pushToTalk,
    micPermission: state.micPermission,
    gameDetected: Boolean(activeTabSession?.onSmashKarts),
    canvasPresent: Boolean(activeTabSession?.canvasPresent),
    openGameTabs: tabSessions.size,
    activeTabId: state.voice.activeTabId,
    roomCode: state.voice.roomCode,
    detectionMode: state.voice.detectionMode,
    voiceRoomId: state.voice.voiceRoomId,
    uiState: state.voice.uiState,
    participants: state.voice.participants,
    error: state.voice.error,
  };
}

function broadcastState() {
  const payload = buildPublicState();
  chrome.runtime.sendMessage({ type: MSG.STATE_UPDATED, payload }, () => {
    void chrome.runtime.lastError;
  });
}

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [offscreenUrl],
  });

  if (existingContexts.length > 0) return;

  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification:
      'Maintain persistent WebRTC LiveKit voice connection and microphone audio while the popup is closed.',
  });
}

async function callBackend(path, { method = 'GET', body } = {}) {
  await initPromise;
  const url = `${state.backendUrl.replace(/\/+$/, '')}${path}`;
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-smashvoice-client-id': state.clientId,
      'x-smashvoice-display-name': state.displayName,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Backend request failed (${res.status})`);
  }
  return data;
}

async function disconnectVoice({ nextUiState, manual = false, notifyBackend = true } = {}) {
  const prevRoomCode = state.voice.roomCode;
  state.voice.generation += 1;
  state.voice.activeTabId = null;
  state.voice.roomCode = null;
  state.voice.voiceRoomId = null;
  state.voice.participants = [];
  state.voice.error = null;
  state.voice.manuallyDisconnected = manual;
  state.voice.uiState = nextUiState || computeIdleUiState();

  try {
    chrome.runtime.sendMessage({ type: MSG.OFFSCREEN_DISCONNECT }, () => {
      void chrome.runtime.lastError;
    });
  } catch (_) {
    // Offscreen may not exist yet
  }

  if (notifyBackend && prevRoomCode) {
    callBackend('/api/voice/leave', {
      method: 'POST',
      body: { roomCode: prevRoomCode },
    }).catch(() => {});
  }

  broadcastState();
}

async function connectToRoom({ tabId, roomCode, detectionMode }) {
  await initPromise;

  const normalizedCode = String(roomCode || '').trim().toUpperCase();
  if (!normalizedCode) return;

  // Avoid duplicate connections if already in this exact room
  if (
    state.voice.roomCode === normalizedCode &&
    (state.voice.uiState === UI_STATES.VOICE_CONNECTED ||
      state.voice.uiState === UI_STATES.CONNECTING_VOICE)
  ) {
    return;
  }

  const myGen = ++state.voice.generation;
  const previousRoom = state.voice.roomCode;

  state.voice.manuallyDisconnected = false;
  state.voice.activeTabId = tabId;
  state.voice.roomCode = normalizedCode;
  state.voice.detectionMode = detectionMode;
  state.voice.error = null;
  state.voice.uiState = UI_STATES.CONNECTING_VOICE;
  broadcastState();

  try {
    if (previousRoom && previousRoom !== normalizedCode) {
      chrome.runtime.sendMessage({ type: MSG.OFFSCREEN_DISCONNECT }, () => {
        void chrome.runtime.lastError;
      });
      await callBackend('/api/voice/leave', {
        method: 'POST',
        body: { roomCode: previousRoom },
      }).catch(() => {});
    }

    const joinData = await callBackend('/api/voice/join', {
      method: 'POST',
      body: {
        roomCode: normalizedCode,
        displayName: state.displayName,
      },
    });

    if (myGen !== state.voice.generation) {
      return; // Superseded by a newer room switch or disconnect
    }

    state.voice.voiceRoomId = joinData.voiceRoomId;
    await ensureOffscreenDocument();

    if (myGen !== state.voice.generation) {
      return;
    }

    chrome.runtime.sendMessage(
      {
        type: MSG.OFFSCREEN_CONNECT,
        payload: {
          generation: myGen,
          backendUrl: state.backendUrl,
          clientId: state.clientId,
          displayName: state.displayName,
          voiceRoomId: joinData.voiceRoomId,
          iceServers: joinData.iceServers,
          muted: state.muted,
          volume: state.volume,
        },
      },
      () => {
        void chrome.runtime.lastError;
      }
    );
  } catch (err) {
    if (myGen !== state.voice.generation) return;
    state.voice.error = err.message || 'Failed to connect to voice.';
    state.voice.uiState = err.message?.toLowerCase().includes('fetch')
      ? UI_STATES.NETWORK_DISCONNECTED
      : computeIdleUiState();
    broadcastState();
  }
}

async function openPermissionPrompt() {
  const url = chrome.runtime.getURL(PERMISSION_PATH);
  await chrome.tabs.create({ url, active: true });
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (!tabSessions.has(tabId)) return;
  tabSessions.delete(tabId);

  if (state.voice.activeTabId === tabId) {
    disconnectVoice({
      nextUiState: computeIdleUiState(),
      manual: false,
      notifyBackend: true,
    });
  } else {
    if (
      state.voice.uiState === UI_STATES.WAITING_FOR_MATCH ||
      state.voice.uiState === UI_STATES.AUTO_DETECTION_UNAVAILABLE
    ) {
      state.voice.uiState = computeIdleUiState();
    }
    broadcastState();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const type = message?.type;

  if (type === MSG.GAME_STATUS_UPDATE && sender.tab?.id) {
    const tabId = sender.tab.id;
    const payload = message.payload || {};
    tabSessions.set(tabId, payload);

    if (payload.roomCode && !state.voice.manuallyDisconnected) {
      connectToRoom({
        tabId,
        roomCode: payload.roomCode,
        detectionMode: payload.detectionMode || 'automatic',
      });
    } else if (
      !payload.roomCode &&
      state.voice.activeTabId === tabId &&
      state.voice.detectionMode === 'automatic'
    ) {
      disconnectVoice({ nextUiState: computeIdleUiState(), manual: false });
    } else if (!state.voice.roomCode) {
      state.voice.uiState = computeIdleUiState();
      broadcastState();
    }
    return false;
  }

  if (type === MSG.GAME_TAB_UNLOADING && sender.tab?.id) {
    const tabId = sender.tab.id;
    tabSessions.delete(tabId);
    if (state.voice.activeTabId === tabId) {
      disconnectVoice({ nextUiState: computeIdleUiState(), manual: false });
    } else {
      broadcastState();
    }
    return false;
  }

  if (type === MSG.GET_STATE) {
    initPromise.then(() => {
      if (!state.voice.roomCode && state.voice.uiState === UI_STATES.GAME_NOT_DETECTED) {
        state.voice.uiState = computeIdleUiState();
      }
      sendResponse(buildPublicState());
    });
    return true;
  }

  if (type === MSG.JOIN_ROOM_MANUAL) {
    const roomCode = message.payload?.roomCode;
    const preferred = getPreferredGameTab();
    const tabId = preferred ? preferred.tabId : null;
    connectToRoom({ tabId, roomCode, detectionMode: 'manual' });
    sendResponse({ ok: true });
    return false;
  }

  if (type === MSG.LEAVE_VOICE) {
    disconnectVoice({
      nextUiState: UI_STATES.MANUALLY_DISCONNECTED,
      manual: true,
      notifyBackend: true,
    });
    sendResponse({ ok: true });
    return false;
  }

  if (type === MSG.TOGGLE_MUTE || type === MSG.SET_MUTED) {
    const nextMuted =
      type === MSG.TOGGLE_MUTE ? !state.muted : Boolean(message.payload?.muted);
    state.muted = nextMuted;
    chrome.runtime.sendMessage(
      { type: MSG.OFFSCREEN_SET_MUTED, payload: { muted: nextMuted } },
      () => void chrome.runtime.lastError
    );
    broadcastState();
    sendResponse({ muted: nextMuted });
    return false;
  }

  if (type === MSG.SET_VOLUME) {
    const vol = Math.max(0, Math.min(1, Number(message.payload?.volume ?? 1)));
    state.volume = vol;
    chrome.storage.local.set({ volume: vol });
    chrome.runtime.sendMessage(
      { type: MSG.OFFSCREEN_SET_VOLUME, payload: { volume: vol } },
      () => void chrome.runtime.lastError
    );
    broadcastState();
    sendResponse({ volume: vol });
    return false;
  }

  if (type === MSG.SET_PTT) {
    state.pushToTalk = Boolean(message.payload?.enabled);
    chrome.storage.local.set({ pushToTalk: state.pushToTalk });
    broadcastState();
    sendResponse({ pushToTalk: state.pushToTalk });
    return false;
  }

  if (type === MSG.SET_DISPLAY_NAME) {
    const name = String(message.payload?.displayName || '').trim().slice(0, 24);
    if (name) {
      state.displayName = name;
      chrome.storage.local.set({ displayName: name });
      broadcastState();
    }
    sendResponse({ displayName: state.displayName });
    return false;
  }

  if (type === MSG.SET_BACKEND_URL) {
    const url = String(message.payload?.backendUrl || '').trim();
    if (url) {
      state.backendUrl = url;
      chrome.storage.local.set({ backendUrl: url });
      broadcastState();
    }
    sendResponse({ backendUrl: state.backendUrl });
    return false;
  }

  if (type === MSG.REQUEST_MIC_PERMISSION) {
    openPermissionPrompt();
    sendResponse({ ok: true });
    return false;
  }

  if (type === MSG.MIC_PERMISSION_GRANTED) {
    state.micPermission = 'granted';
    chrome.storage.local.set({ micPermission: 'granted' });
    if (state.voice.uiState === UI_STATES.MIC_PERMISSION_REQUIRED && state.voice.roomCode) {
      connectToRoom({
        tabId: state.voice.activeTabId,
        roomCode: state.voice.roomCode,
        detectionMode: state.voice.detectionMode,
      });
    } else {
      state.voice.uiState = computeIdleUiState();
      broadcastState();
    }
    return false;
  }

  if (type === MSG.MIC_PERMISSION_DENIED) {
    state.micPermission = 'denied';
    chrome.storage.local.set({ micPermission: 'denied' });
    state.voice.uiState = UI_STATES.MIC_PERMISSION_REQUIRED;
    state.voice.error = 'Microphone permission was denied. Allow microphone access to speak.';
    broadcastState();
    return false;
  }

  if (type === MSG.OFFSCREEN_STATE_CHANGED) {
    const payload = message.payload || {};
    if (payload.generation && payload.generation !== state.voice.generation) {
      return false; // Stale offscreen event from previous connection generation
    }

    if (payload.status === 'connected') {
      state.voice.uiState = UI_STATES.VOICE_CONNECTED;
      state.voice.error = null;
      state.micPermission = 'granted';
      chrome.storage.local.set({ micPermission: 'granted' });
    } else if (payload.status === 'reconnecting') {
      state.voice.uiState = UI_STATES.RECONNECTING;
    } else if (payload.status === 'disconnected') {
      if (!state.voice.manuallyDisconnected) {
        state.voice.uiState = payload.reason
          ? UI_STATES.NETWORK_DISCONNECTED
          : computeIdleUiState();
        state.voice.error = payload.reason || null;
      }
    } else if (payload.status === 'mic_permission_required') {
      state.micPermission = 'denied';
      state.voice.uiState = UI_STATES.MIC_PERMISSION_REQUIRED;
      state.voice.error = payload.error || 'Microphone permission is required.';
    } else if (payload.status === 'error') {
      state.voice.uiState = UI_STATES.NETWORK_DISCONNECTED;
      state.voice.error = payload.error || 'Voice connection error.';
    }

    if (Array.isArray(payload.participants)) {
      state.voice.participants = payload.participants;
    }

    broadcastState();
    return false;
  }

  return false;
});

