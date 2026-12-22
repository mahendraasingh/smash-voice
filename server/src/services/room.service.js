const crypto = require('crypto');
const { config } = require('../config/livekit');

const ROOM_CODE_REGEX = /^[A-Z0-9_-]{3,24}$/;

/**
 * In-memory registry of active voice rooms and their participants.
 * Keyed by deterministic HMAC-derived voiceRoomId (never stores raw room codes).
 */
const rooms = new Map();
const clientSessions = new Map();

/**
 * Validates and normalizes a Smash Karts private room code.
 * @param {string} rawCode
 * @returns {string}
 */
function normalizeRoomCode(rawCode) {
  if (typeof rawCode !== 'string') {
    const err = new Error('Room code must be a string.');
    err.statusCode = 400;
    throw err;
  }

  const normalized = rawCode.trim().toUpperCase();
  if (!ROOM_CODE_REGEX.test(normalized)) {
    const err = new Error(
      'Invalid room code. Use 3-24 alphanumeric characters, hyphens, or underscores.'
    );
    err.statusCode = 400;
    throw err;
  }

  return normalized;
}

/**
 * Deterministically maps a Smash Karts private room code to a LiveKit room ID
 * using HMAC-SHA256 so raw room codes are not stored or exposed.
 * @param {string} normalizedCode
 * @returns {string}
 */
function deriveVoiceRoomId(normalizedCode) {
  const hmac = crypto
    .createHmac('sha256', config.roomHashSecret)
    .update(`smashvoice:v1:${normalizedCode}`)
    .digest('hex');

  return `private_${hmac.slice(0, 24)}`;
}

/**
 * Registers or moves a participant into a voice room.
 * Automatically removes them from any previous room.
 */
function joinRoom({ clientId, displayName, roomCode }) {
  const normalizedCode = normalizeRoomCode(roomCode);
  const voiceRoomId = deriveVoiceRoomId(normalizedCode);

  const existing = clientSessions.get(clientId);
  if (existing && existing.voiceRoomId !== voiceRoomId) {
    removeParticipantFromRoom(clientId, existing.voiceRoomId);
  }

  if (!rooms.has(voiceRoomId)) {
    rooms.set(voiceRoomId, new Map());
  }

  const now = Date.now();
  const participant = {
    clientId,
    displayName,
    muted: false,
    connectedAt: existing && existing.voiceRoomId === voiceRoomId ? existing.connectedAt : now,
    lastSeen: now,
  };

  rooms.get(voiceRoomId).set(clientId, participant);
  clientSessions.set(clientId, {
    voiceRoomId,
    displayName,
    connectedAt: participant.connectedAt,
    lastSeen: now,
  });

  return {
    voiceRoomId,
    participant,
    participants: listRoomParticipants(voiceRoomId),
  };
}

function removeParticipantFromRoom(clientId, voiceRoomId) {
  const roomMap = rooms.get(voiceRoomId);
  if (!roomMap) return false;

  const removed = roomMap.delete(clientId);
  if (roomMap.size === 0) {
