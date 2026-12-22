const dotenv = require('dotenv');

dotenv.config();

const config = {
  port: Number(process.env.PORT) || 3001,
  nodeEnv: process.env.NODE_ENV || 'development',
  allowedOrigins: (process.env.ALLOWED_ORIGINS || 'http://localhost:3001,chrome-extension://*')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  roomHashSecret: process.env.ROOM_HASH_SECRET || '',
  livekitUrl: process.env.LIVEKIT_URL || '',
  livekitApiKey: process.env.LIVEKIT_API_KEY || '',
  livekitApiSecret: process.env.LIVEKIT_API_SECRET || '',
  livekitTokenTtl: process.env.LIVEKIT_TOKEN_TTL || '15m',
};

function isLiveKitConfigured() {
  return Boolean(
    config.livekitUrl &&
      config.livekitApiKey &&
      config.livekitApiSecret &&
      !config.livekitUrl.includes('your-project.livekit.cloud') &&
      !config.livekitApiKey.includes('your-livekit-api-key')
  );
}

function assertServerSecrets() {
  if (!config.roomHashSecret || config.roomHashSecret.length < 16) {
    throw new Error('ROOM_HASH_SECRET must be set and at least 16 characters long.');
  }
}

module.exports = {
  config,
  isLiveKitConfigured,
  assertServerSecrets,
};

