const { AccessToken, TrackSource } = require('livekit-server-sdk');
const { config, isLiveKitConfigured } = require('../config/livekit');

/**
 * Generates a short-lived LiveKit access token for audio-only voice chat.
 * Never exposes LIVEKIT_API_SECRET to clients.
 */
async function createVoiceToken({ voiceRoomId, clientId, displayName }) {
  if (!config.livekitApiKey || !config.livekitApiSecret || !config.livekitUrl) {
    const err = new Error('LiveKit server credentials are not configured.');
    err.statusCode = 503;
    throw err;
  }

  const token = new AccessToken(config.livekitApiKey, config.livekitApiSecret, {
    identity: clientId,
    name: displayName,
    ttl: config.livekitTokenTtl,
  });

  token.addGrant({
    roomJoin: true,
    room: voiceRoomId,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canPublishSources: [TrackSource.MICROPHONE],
  });

  const jwt = await token.toJwt();

  return {
    token: jwt,
    livekitUrl: config.livekitUrl,
    livekitConfigured: isLiveKitConfigured(),
  };
}

module.exports = {
  createVoiceToken,
};
