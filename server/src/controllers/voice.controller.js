const roomService = require('../services/room.service');

const FREE_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

async function joinVoice(req, res, next) {
  try {
    const { roomCode } = req.body || {};
    const { clientId, displayName } = req.smashClient;

    const { voiceRoomId, participant, participants } = roomService.joinRoom({
      clientId,
      displayName,
      roomCode,
    });

    const io = req.app.get('io');
    if (io) {
      io.to(voiceRoomId).emit('voice:participants', { voiceRoomId, participants });
    }

    return res.status(200).json({
      mode: 'p2p',
      voiceRoomId,
      iceServers: FREE_ICE_SERVERS,
      participant,
      participants,
    });
  } catch (err) {
    return next(err);
  }
}

function leaveVoice(req, res, next) {
  try {
    const { roomCode } = req.body || {};
    const { clientId } = req.smashClient;

    const result = roomService.leaveRoom({ clientId, roomCode });

    const io = req.app.get('io');
    if (io && result.left && result.voiceRoomId) {
      io.to(result.voiceRoomId).emit('rtc:peer-left', {
        voiceRoomId: result.voiceRoomId,
        clientId,
      });
    }

    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

function getVoiceStatus(req, res, next) {
  try {
    const { clientId } = req.smashClient;
    const status = roomService.getStatus({ clientId });
    return res.status(200).json(status);
  } catch (err) {
    return next(err);
  }
}

function getRoomParticipants(req, res, next) {
  try {
    const { clientId } = req.smashClient;
    const roomCode = req.query.roomCode;
    const data = roomService.getParticipants({ clientId, roomCode });
    return res.status(200).json(data);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  joinVoice,
  leaveVoice,
  getVoiceStatus,
  getRoomParticipants,
};
