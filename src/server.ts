import { env } from './config/env.js';
import { createApp, logger } from './app.js';
import { pool } from './db/client.js';

const app = createApp();
const server = app.listen(env.PORT, () => logger.info(`${env.APP_NAME} API listening on port ${env.PORT}`));

const shutdown = (signal: string) => {
  logger.info(`${signal} received, shutting down`);
  server.close(() => void pool.end().then(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
