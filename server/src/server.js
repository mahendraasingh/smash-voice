const http = require('http');
const { Server } = require('socket.io');
const app = require('./app');
const { config, assertServerSecrets } = require('./config/livekit');
const roomService = require('./services/room.service');

assertServerSecrets();

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: config.nodeEnv === 'development' ? '*' : config.allowedOrigins,
    methods: ['GET', 'POST'],
  },
});

app.set('io', io);

/** Map<clientId, socketId> for direct P2P signaling relay */
const clientSockets = new Map();

function getPeerRoom(clientId) {
  const status = roomService.getStatus({ clientId });
  return status.connected ? status.voiceRoomId : null;
}

io.on('connection', (socket) => {
  const clientId = socket.handshake.auth?.clientId;
  const displayName = String(socket.handshake.auth?.displayName || 'Player').slice(0, 24);

  if (!clientId) {
    socket.disconnect(true);
    return;
  }

  clientSockets.set(clientId, socket.id);

  socket.on('rtc:join', ({ voiceRoomId }) => {
    const activeRoomId = getPeerRoom(clientId);
    if (!activeRoomId || activeRoomId !== voiceRoomId) return;

    socket.join(voiceRoomId);
    socket.data.voiceRoomId = voiceRoomId;

    const { participants } = roomService.getParticipants({ clientId });
    const otherPeers = participants.filter((p) => p.clientId !== clientId);

    // Send existing peers to the newly joined client so it initiates P2P offers
    socket.emit('rtc:peers', { voiceRoomId, peers: otherPeers });

    // Notify existing peers about the newcomer
    socket.to(voiceRoomId).emit('rtc:peer-joined', {
      clientId,
      displayName,
      muted: false,
    });
  });

