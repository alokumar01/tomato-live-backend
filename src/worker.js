import { env } from './config/env.js';
import { prisma } from './db.js';
import { logger } from './logger.js';
import { redis } from './redis.js';
import { createDispatchQueue } from './queues/dispatch.queue.js';
import { startDispatchWorker } from './modules/dispatch/dispatch.worker.js';

await Promise.all([prisma.$connect(), redis.connect()]);
const { queue, connection: queueConnection } = createDispatchQueue(env.REDIS_URL);
await queue.waitUntilReady();
const dispatchWorker = startDispatchWorker({ prisma, redis, queue });
logger.info({ concurrency: env.DISPATCH_WORKER_CONCURRENCY }, 'Tomato Live dispatch worker started');

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down dispatch worker');
  await Promise.allSettled([dispatchWorker.close(), queue.close(), queueConnection.quit(), prisma.$disconnect(), redis.quit()]);
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
