import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './db.js';
import { logger } from './logger.js';
import { redis } from './redis.js';

const app = createApp({ prisma, redis });
const server = createServer(app);

await redis.connect();
server.listen(env.PORT, () => logger.info({ port: env.PORT }, 'Tomato Live API listening'));

let shuttingDown = false;
/** @param {string} signal */
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');
  server.close(async (error) => {
    if (error) logger.error({ err: error }, 'HTTP server close failed');
    await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    process.exit(error ? 1 : 0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
