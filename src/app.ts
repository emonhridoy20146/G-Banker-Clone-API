import cors from 'cors';
import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { pino } from 'pino';
import { pinoHttp } from 'pino-http';
import { sql } from 'drizzle-orm';
import { env } from './config/env.js';
import { db } from './db/client.js';
import { authenticate } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { authRouter } from './modules/auth/routes.js';
import { registerModules } from './modules/index.js';
import { buildOpenApi } from './openapi.js';
import { home } from './home.js';

const logLevel = (): string => {
  if (env.isTest) return 'silent';
  return env.isProd ? 'info' : 'debug';
};

export const logger = pino({
  level: logLevel(),
  redact: ['req.headers.authorization', 'req.headers.cookie'],
  ...(env.isProd || env.isTest ? {} : { transport: { target: 'pino-pretty', options: { singleLine: true } } }),
});

export function createApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({ origin: env.corsOrigins, credentials: true }));
  app.use(
    pinoHttp({
      logger,
      autoLogging: !env.isTest,
      serializers: {
        req: (req: { method: string; url: string }) => ({ method: req.method, url: req.url }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(express.json({ limit: '2mb' }));

  if (env.STORAGE_DRIVER === 'local') {
    app.use('/uploads', express.static(path.resolve(env.STORAGE_LOCAL_DIR), { index: false, dotfiles: 'deny', maxAge: '1d' }));
  }

  app.get('/', home);
  const api = Router();
  api.get('/', home);
  api.get('/health', (_req, res) => void res.json({ status: 'ok', version: process.env.npm_package_version ?? '0.1.0', time: new Date().toISOString() }));
  api.get('/health/ready', async (_req, res) => {
    await db.execute(sql`select 1`);
    res.json({ status: 'ok' });
  });
  api.get('/openapi.json', (req, res) => void res.json(buildOpenApi(req.app, process.env.npm_package_version ?? '0.1.0')));
  api.use('/auth', authRouter);

  // Everything below needs a session bound to an office.
  const secured = Router();
  secured.use(authenticate());
  registerModules(secured);
  api.use(secured);

  app.use('/api/v1', api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
