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
