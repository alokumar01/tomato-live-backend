import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export const dispatchQueueName = 'tomato-dispatch';

export function createDispatchQueue(redisUrl, queueName = dispatchQueueName) {
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const queue = new Queue(queueName, {
    connection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 1_000 },
      removeOnComplete: { age: 3_600, count: 1_000 },
      removeOnFail: { age: 86_400, count: 1_000 },
    },
  });
  return { queue, connection };
}

export async function enqueueDispatch(queue, orderId, delay = 0) {
  return queue.add('dispatch-order', { orderId }, { delay });
}

export async function enqueueOfferExpiry(queue, offerId, expiresAt) {
  const delay = Math.max(0, new Date(expiresAt).getTime() - Date.now());
  return queue.add('expire-offer', { offerId }, { delay, jobId: `expire-${offerId}` });
}
