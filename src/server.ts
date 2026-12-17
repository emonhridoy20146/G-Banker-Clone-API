import { env } from './config/env.js';
import { createApp, logger } from './app.js';
import { pool } from './db/client.js';

const app = createApp();
const server = app.listen(env.PORT, () => logger.info(`${env.APP_NAME} API listening on port ${env.PORT}`));

const FORCED_EXIT_MS = 10_000;

const closePoolAndExit = async (): Promise<void> => {
  await pool.end();
  process.exit(0);
};

const shutdown = (signal: string) => {
  logger.info(`${signal} received, shutting down`);
  server.close(() => void closePoolAndExit());
  setTimeout(() => process.exit(1), FORCED_EXIT_MS).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
