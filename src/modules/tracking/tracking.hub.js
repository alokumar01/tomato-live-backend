import { Redis } from 'ioredis';
import { trackingChannel } from '../../lib/tracking-pubsub.js';
import { getTrackingSnapshot } from './tracking.service.js';

const terminalStatuses = new Set(['DELIVERED', 'CANCELLED']);

function eventName(notification, snapshot) {
  if (terminalStatuses.has(snapshot.status)) return 'order.terminal';
  if (notification?.type === 'rider.location') return 'tracking.location';
  if (notification?.type === 'rider.assigned') return 'rider.assigned';
  if (notification?.type === 'order.payment') return 'order.payment';
  if (notification?.type === 'order.status') return 'order.status';
  return 'tracking.snapshot';
}

function eventFrame(name, snapshot) {
  return `event: ${name}\ndata: ${JSON.stringify(snapshot)}\n\n`;
}

function write(entry, value) {
  if (entry.closed || entry.response.destroyed || entry.response.writableEnded) return false;
  const writable = entry.response.write(value);
  if (!writable) entry.close();
  return writable;
}

export async function createTrackingHub({ prisma, redis, redisUrl, logger, refreshIntervalMs = 15_000 }) {
  const subscriber = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
  await subscriber.connect();
  subscriber.on('error', (error) => logger.warn({ err: error }, 'Tracking Redis subscriber error'));
  const subscriptions = new Set();

  async function refresh(entry, notification) {
    if (entry.closed) return;
    if (entry.refreshing) {
      entry.pendingNotification = notification ?? entry.pendingNotification;
      return entry.refreshing;
    }

    entry.refreshing = (async () => {
      try {
        const snapshot = await getTrackingSnapshot(prisma, redis, entry.orderId, entry.actor);
        if (entry.closed) return;
        entry.riderId = snapshot.rider_id;
        write(entry, eventFrame(eventName(notification, snapshot), snapshot));
        if (terminalStatuses.has(snapshot.status)) entry.close();
      } catch (error) {
        logger.error({ err: error, orderId: entry.orderId }, 'Tracking snapshot refresh failed');
        if (!entry.headersSent) entry.close();
        else {
          write(entry, `event: tracking.error\ndata: ${JSON.stringify({ error: 'Tracking is temporarily unavailable' })}\n\n`);
          entry.close();
        }
      } finally {
        entry.refreshing = null;
        if (!entry.closed && entry.pendingNotification) {
          const pending = entry.pendingNotification;
          entry.pendingNotification = null;
          void refresh(entry, pending);
        }
      }
    })();
    return entry.refreshing;
  }

  const onMessage = (_channel, rawMessage) => {
    let notification;
    try {
      notification = JSON.parse(rawMessage);
    } catch {
      logger.warn('Ignored malformed tracking notification');
      return;
    }

    for (const entry of subscriptions) {
      const matchesOrder = notification.orderId && notification.orderId === entry.orderId;
      const matchesRider = notification.riderId && notification.riderId === entry.riderId;
      if (matchesOrder || matchesRider) void refresh(entry, notification);
    }
  };
  subscriber.on('message', onMessage);
  await subscriber.subscribe(trackingChannel);

  const timer = setInterval(() => {
    for (const entry of subscriptions) {
      if (!write(entry, ': keepalive\n\n')) continue;
      void refresh(entry, null);
    }
  }, refreshIntervalMs);
  timer.unref();

  function subscribe(response, orderId, actor) {
    const entry = {
      orderId,
      actor,
      riderId: null,
      response,
      headersSent: response.headersSent,
      closed: false,
      refreshing: null,
      pendingNotification: null,
      close: null,
    };
    entry.close = () => {
      if (entry.closed) return;
      entry.closed = true;
      subscriptions.delete(entry);
      response.removeListener('close', entry.onClose);
      if (!response.destroyed && !response.writableEnded) response.end();
    };
    entry.onClose = () => entry.close();
    subscriptions.add(entry);
    response.on('close', entry.onClose);
    void refresh(entry, { type: 'tracking.snapshot' });
    return entry;
  }

  return {
    subscribe,
    get activeCount() { return subscriptions.size; },
    async close() {
      clearInterval(timer);
      for (const entry of [...subscriptions]) entry.close();
      subscriber.removeListener('message', onMessage);
      try {
        await subscriber.quit();
      } catch {
        subscriber.disconnect();
      }
    },
  };
}
