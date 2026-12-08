import express from 'express';
import mongoose from 'mongoose';
import { ApiError, errorHandler } from './lib/http.js';
import { loadAuthConfig } from './config.js';
import { requireSession } from './middleware/session.js';
import { accessRoutes, inviteRoutes } from './routes/access.js';
import { authRoutes } from './routes/auth.js';
import { batchRoutes } from './routes/batches.js';
import { catalogRoutes } from './routes/catalog.js';
import { runRoutes } from './routes/runs.js';
import { verificationDelivery } from './services/mail.js';

export function createApp({ auth = loadAuthConfig(), deliver = verificationDelivery(auth), identify = requireSession } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((request, response, next) => {
    const host = request.get('Host');
    const port = request.socket.localPort;
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(host)) return next(new ApiError(403, 'Use the local backend address.'));
    const origin = request.get('Origin');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && origin && origin !== auth.origin) {
      return next(new ApiError(403, 'This request must come from the PG application.'));
    }
    response.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    next();
  });
  app.use(express.json({ limit: '128kb' }));
  app.get('/api/v1/health', (request, response) => {
    const connected = mongoose.connection.readyState === 1;
    response.status(connected ? 200 : 503).json({ status: connected ? 'ok' : 'unavailable', mode: 'local-demo' });
  });
  app.use('/api/v1/auth', authRoutes(auth, deliver));
  app.use('/api/v1', identify);
  app.use('/api/v1/access', inviteRoutes(auth, deliver), accessRoutes);
  app.use('/api/v1/runs', runRoutes);
  app.use('/api/v1', batchRoutes, catalogRoutes);
  app.use((request, response, next) => next(new ApiError(404, 'Endpoint was not found.')));
  app.use(errorHandler);
  return app;
}
