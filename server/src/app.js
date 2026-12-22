const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { config, isLiveKitConfigured } = require('./config/livekit');
const voiceRoutes = require('./routes/voice.routes');

const app = express();

app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (config.nodeEnv === 'development') return callback(null, true);
      const allowed = config.allowedOrigins.some((pattern) => {
        if (pattern.endsWith('*')) {
          return origin.startsWith(pattern.slice(0, -1));
        }
        return origin === pattern;
      });
      if (allowed) return callback(null, true);
      return callback(new Error('Origin not allowed by CORS policy'));
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'x-smashvoice-client-id',
      'x-smashvoice-display-name',
    ],
  })
);
app.use(express.json({ limit: '16kb' }));

app.get('/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'smashvoice-backend',
    livekitConfigured: isLiveKitConfigured(),
  });
});

app.use('/api/voice', voiceRoutes);

app.use((_req, res) => {
  res.status(404).json({ error: 'Endpoint not found.' });
});

app.use((err, _req, res, _next) => {
  const status = err.statusCode || 500;
  const message =
    status >= 500 && config.nodeEnv === 'production'
      ? 'Internal server error.'
      : err.message || 'Internal server error.';
  res.status(status).json({ error: message });
});

module.exports = app;

