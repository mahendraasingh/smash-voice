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

  socket.on('rtc:offer', ({ to, sdp }) => {
    const senderRoom = getPeerRoom(clientId);
    const targetRoom = getPeerRoom(to);
    if (!senderRoom || senderRoom !== targetRoom) return;

    const targetSocketId = clientSockets.get(to);
    if (targetSocketId) {
      io.to(targetSocketId).emit('rtc:offer', {
        from: clientId,
        fromName: displayName,
        sdp,
      });
    }
  });

  socket.on('rtc:answer', ({ to, sdp }) => {
    const senderRoom = getPeerRoom(clientId);
    const targetRoom = getPeerRoom(to);
    if (!senderRoom || senderRoom !== targetRoom) return;

    const targetSocketId = clientSockets.get(to);
    if (targetSocketId) {
      io.to(targetSocketId).emit('rtc:answer', {
        from: clientId,
        sdp,
      });
    }
  });

  socket.on('rtc:ice-candidate', ({ to, candidate }) => {
    const senderRoom = getPeerRoom(clientId);
    const targetRoom = getPeerRoom(to);
    if (!senderRoom || senderRoom !== targetRoom) return;

    const targetSocketId = clientSockets.get(to);
    if (targetSocketId) {
      io.to(targetSocketId).emit('rtc:ice-candidate', {
        from: clientId,
        candidate,
      });
    }
  });

  socket.on('rtc:mute', ({ muted }) => {
    const updated = roomService.setParticipantMute({ clientId, muted });
    if (updated) {
      socket.to(updated.voiceRoomId).emit('rtc:peer-mute', {
        clientId,
        muted: Boolean(muted),
      });
    }
  });

  socket.on('rtc:speaking', ({ speaking }) => {
    const roomId = getPeerRoom(clientId);
    if (roomId) {
      socket.to(roomId).emit('rtc:peer-speaking', {
        clientId,
        speaking: Boolean(speaking),
      });
    }
  });

  const handleDisconnect = () => {
    if (clientSockets.get(clientId) === socket.id) {
      clientSockets.delete(clientId);
    }
    const result = roomService.leaveRoom({ clientId });
    if (result.left && result.voiceRoomId) {
      socket.to(result.voiceRoomId).emit('rtc:peer-left', {
        voiceRoomId: result.voiceRoomId,
        clientId,
      });
    }
  };

  socket.on('rtc:leave', handleDisconnect);
  socket.on('disconnect', handleDisconnect);
});

const pruneInterval = setInterval(() => {
  roomService.pruneStaleParticipants();
}, 5 * 60 * 1000);
pruneInterval.unref();

server.listen(config.port, () => {
  console.log(`[SmashVoice] P2P WebRTC Signaling Backend listening on http://localhost:${config.port}`);
});
