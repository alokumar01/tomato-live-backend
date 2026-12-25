import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { env } from '../../config/env.js';
import { logger } from '../../logger.js';
import { dispatchQueueName } from '../../queues/dispatch.queue.js';
import { dispatchOrder, expireOffer, reconcileDispatch } from './dispatch.service.js';

export function startDispatchWorker({ prisma, redis, queue, redisUrl = env.REDIS_URL, concurrency = env.DISPATCH_WORKER_CONCURRENCY, queueName = dispatchQueueName }) {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const worker = new Worker(queueName, async (job) => {
    if (job.name === 'dispatch-order') return dispatchOrder(prisma, redis, queue, job.data.orderId);
    if (job.name === 'expire-offer') return expireOffer(prisma, queue, job.data.offerId);
    throw new Error(`Unsupported dispatch job: ${job.name}`);
  }, { connection, concurrency });

  worker.on('completed', (job) => logger.info({ jobId: job.id, jobName: job.name }, 'Dispatch job completed'));
  worker.on('failed', (job, error) => logger.warn({ jobId: job?.id, jobName: job?.name, err: error }, 'Dispatch job failed'));
  worker.on('error', (error) => logger.error({ err: error }, 'Dispatch worker error'));

  const reconcile = async () => {
    try {
      const counts = await reconcileDispatch(prisma, queue);
      if (counts.ready || counts.expired) logger.info(counts, 'Dispatch reconciliation scheduled work');
    } catch (error) {
      logger.error({ err: error }, 'Dispatch reconciliation failed');
    }
  };
  const timer = setInterval(() => void reconcile(), env.DISPATCH_RECONCILE_INTERVAL_MS);
  timer.unref();
  void reconcile();

  return {
    worker,
    async close() {
      clearInterval(timer);
      await worker.close();
      await connection.quit();
    },
  };
}
