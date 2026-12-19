import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import pinoHttp from 'pino-http';

import { env } from './config/env.js';
import { logger } from './utils/logger.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { baseLimiter } from './middleware/rateLimiters.js';
import healthRoutes from './routes/health.js';
import authRoutes from './routes/auth.js';
import businessRoutes from './routes/business.js';
import customerRoutes from './routes/customers.js';
import transactionRoutes from './routes/transactions.js';
import inventoryRoutes from './routes/inventory.js';
import voiceRoutes from './routes/voice.js';
import reportRoutes from './routes/reports.js';
import memberRoutes from './routes/members.js';
import aiRoutes from './routes/ai.js';
import internalRoutes from './routes/internal.js';
import securityRoutes from './routes/security.js';

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1); // behind Render/Vercel proxies

app.use(pinoHttp({ logger }));
app.use(helmet());
app.use(
  cors({
    origin(origin, cb) {
      // Allow non-browser tools (no Origin header) and allow-listed origins only.
      if (!origin || env.corsOrigins.includes(origin)) return cb(null, true);
      return cb(new Error('Origin not allowed by CORS'));
    },
    credentials: true,
    exposedHeaders: ['Idempotent-Replay'],
  })
);
app.use('/internal', internalRoutes); // raw-body HMAC endpoint: must be mounted BEFORE the JSON parser
app.use(express.json({ limit: '100kb' }));
app.use('/api', baseLimiter);

app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/voice', voiceRoutes);

// Routers that share the /api prefix are only entered for their own paths, so unknown /api routes stay 404.
const PRIVATE = /^\/(business|settings|categories|export|account|sales|expenses|credits|transactions|audit|products|inventory|dashboard|reports|members|security|advisor|notifications|integrations|voice\/(?:transcribe|speak))(\/|$)/;
for (const router of [businessRoutes, transactionRoutes, inventoryRoutes, reportRoutes, memberRoutes, securityRoutes, aiRoutes]) {
  app.use('/api', (req, res, next) => (PRIVATE.test(req.path) ? router(req, res, next) : next()));
}

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
