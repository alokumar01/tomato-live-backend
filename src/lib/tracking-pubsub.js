export const trackingChannel = 'tracking:updates';

export async function publishTrackingUpdate(redis, notification, logger) {
  try {
    await redis.publish(trackingChannel, JSON.stringify(notification));
  } catch (error) {
    // The PostgreSQL or Redis location write is already committed; SSE refresh will catch up.
    logger.warn({ err: error, type: notification.type }, 'Tracking notification publish failed');
  }
}
