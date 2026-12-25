import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './db.js';
import { logger } from './logger.js';
import { redis } from './redis.js';
import { createDispatchQueue } from './queues/dispatch.queue.js';
import { createTrackingHub } from './modules/tracking/tracking.hub.js';
import { publishTrackingUpdate } from './lib/tracking-pubsub.js';
import { createGeminiProvider } from './modules/support/gemini.provider.js';

const { queue: dispatchQueue, connection: dispatchQueueConnection } = createDispatchQueue(env.REDIS_URL);
await redis.connect();
const trackingHub = await createTrackingHub({ prisma, redis, redisUrl: env.REDIS_URL, logger, refreshIntervalMs: env.TRACKING_REFRESH_INTERVAL_MS });
const publishTracking = (notification) => publishTrackingUpdate(redis, notification, logger);
const supportProvider = createGeminiProvider({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, timeoutMs: env.GEMINI_REQUEST_TIMEOUT_MS });
const app = createApp({ prisma, redis, dispatchQueue, trackingHub, publishTracking, supportProvider });
const server = createServer(app);
server.listen(env.PORT, '0.0.0.0', () => logger.info({ port: env.PORT }, 'Tomato Live API listening'));

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');
  await trackingHub.close();
  server.close(async (error) => {
    if (error) logger.error({ err: error }, 'HTTP server close failed');
    await Promise.allSettled([dispatchQueue.close(), dispatchQueueConnection.quit(), prisma.$disconnect(), redis.quit()]);
    process.exit(error ? 1 : 0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
