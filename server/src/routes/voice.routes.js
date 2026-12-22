const express = require('express');
const voiceController = require('../controllers/voice.controller');
const { requireClientAuth, joinRateLimiter } = require('../middleware/auth.middleware');

const router = express.Router();

router.post('/join', joinRateLimiter, requireClientAuth, voiceController.joinVoice);
router.post('/leave', requireClientAuth, voiceController.leaveVoice);
router.get('/status', requireClientAuth, voiceController.getVoiceStatus);
router.get('/participants', requireClientAuth, voiceController.getRoomParticipants);

module.exports = router;

