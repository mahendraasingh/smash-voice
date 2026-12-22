const rateLimit = require('express-rate-limit');

const CLIENT_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/;

/**
 * Validates extension client identity headers so participants cannot spoof
 * arbitrary identities or leave blank identities.
 */
function requireClientAuth(req, res, next) {
  const clientId = req.header('x-smashvoice-client-id');
  if (!clientId || !CLIENT_ID_REGEX.test(clientId)) {
    return res.status(401).json({
      error: 'Missing or invalid x-smashvoice-client-id header.',
    });
  }

  const rawName = req.header('x-smashvoice-display-name') || req.body?.displayName || 'Player';
  const displayName = String(rawName)
    .replace(/[^\w\s.-]/g, '')
    .trim()
    .slice(0, 24) || 'Player';

  req.smashClient = {
    clientId,
    displayName,
  };

  return next();
}

/**
 * Rate limiter for token-generation and room-join requests to prevent
 * room enumeration and abuse.
 */
const joinRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many room join requests. Please wait a moment and try again.',
  },
});

module.exports = {
  requireClientAuth,
  joinRateLimiter,
};

