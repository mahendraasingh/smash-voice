const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.ROOM_HASH_SECRET = 'test-secret-key-at-least-32-chars-long';
process.env.LIVEKIT_URL = 'wss://test.livekit.cloud';
process.env.LIVEKIT_API_KEY = 'APITestKey123';
process.env.LIVEKIT_API_SECRET = 'TestSecretAtLeast32CharactersLongForJwt';

const app = require('../src/app');
const roomService = require('../src/services/room.service');

let server;
let baseUrl;

test.before(async () => {
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function api(path, { method = 'GET', clientId = 'client_player_1', displayName = 'Player1', body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(clientId ? { 'x-smashvoice-client-id': clientId } : {}),
      ...(displayName ? { 'x-smashvoice-display-name': displayName } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

test('deterministic HMAC room mapping isolates different rooms and hides raw code', () => {
  const roomA1 = roomService.deriveVoiceRoomId('ABC123');
  const roomA2 = roomService.deriveVoiceRoomId('ABC123');
  const roomB = roomService.deriveVoiceRoomId('XYZ789');

  assert.equal(roomA1, roomA2);
  assert.notEqual(roomA1, roomB);
  assert.ok(roomA1.startsWith('private_'));
  assert.equal(roomA1.includes('ABC123'), false);
});

test('join, multi-user grouping, room switching, and single-user leave', async () => {
  // Player A & B join ABC123
  const joinA = await api('/api/voice/join', {
    method: 'POST',
    clientId: 'client_player_a',
    displayName: 'Alice',
    body: { roomCode: 'abc123' },
  });
  assert.equal(joinA.status, 200);
  assert.equal(joinA.data.mode, 'p2p');
  assert.ok(Array.isArray(joinA.data.iceServers));
  assert.equal(joinA.data.participants.length, 1);

  const joinB = await api('/api/voice/join', {
    method: 'POST',
    clientId: 'client_player_b',
    displayName: 'Bob',
    body: { roomCode: 'ABC123' },
  });
  assert.equal(joinB.status, 200);
