import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { redis } from '../src/redis.js';
import { createToken } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { logger } from '../src/logger.js';
import { publishTrackingUpdate } from '../src/lib/tracking-pubsub.js';
import { riderHeartbeatKey, riderLastSeenKey, riderLocationsKey, updateRiderLocation } from '../src/modules/riders/rider.service.js';
import { createTrackingHub } from '../src/modules/tracking/tracking.hub.js';
import { calculateEtaSeconds, haversineDistanceKm } from '../src/modules/tracking/eta.js';
import { getTrackingSnapshot } from '../src/modules/tracking/tracking.service.js';

const userIds = new Set();
const orderIds = new Set();
const riderIds = new Set();
let trackingHub;
let secondHub;
let firstServer;
let secondServer;
let firstUrl;
let secondUrl;
const publish = (notification) => publishTrackingUpdate(redis, notification, logger);

async function actor(role, options = {}) {
  const user = await prisma.user.create({ data: { email: `p8-${role.toLowerCase()}-${randomUUID()}@example.invalid`, role } });
  userIds.add(user.id);
  if (role === 'RESTAURANT') await prisma.restaurant.create({ data: { id: user.id, latitude: options.lat ?? 31.25, longitude: options.lng ?? 75.7 } });
  if (role === 'RIDER') {
    await prisma.rider.create({ data: { id: user.id, capacity: 2, activeAssignments: options.activeAssignments ?? 0 } });
    riderIds.add(user.id);
  }
  return { id: user.id, role, token: createToken(user) };
}

async function createOrder(customer, restaurant, options = {}) {
  const order = await prisma.order.create({
    data: {
      customerId: customer.id,
      restaurantId: restaurant.id,
      assignedRiderId: options.riderId,
      status: options.status ?? 'READY',
      paymentStatus: options.paymentStatus ?? 'SUCCEEDED',
      total: '18.25',
      deliveryLatitude: options.deliveryLatitude ?? 31.26,
      deliveryLongitude: options.deliveryLongitude ?? 75.71,
      idempotencyKey: randomUUID(),
      requestFingerprint: 'b'.repeat(64),
      readyAt: new Date(),
    },
  });
  orderIds.add(order.id);
  return order;
}

async function listen(app) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

function openEventStream(url, token, orderId) {
  return fetch(`${url}/api/orders/${orderId}/track`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

function createEventReader(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const frames = [];
  const waiters = [];
  let finishRead;
  const ended = new Promise((resolve) => { finishRead = resolve; });

  function addFrame(raw) {
    const event = raw.match(/^event: (.+)$/m)?.[1];
    const data = raw.match(/^data: (.+)$/m)?.[1];
    if (!event || !data) return;
    const frame = { event, data: JSON.parse(data) };
    frames.push(frame);
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      if (!waiters[index].predicate(frame)) continue;
      const [waiter] = waiters.splice(index, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(frame);
    }
  }

  async function pump() {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        finishRead();
        return;
      }
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        addFrame(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
      }
    }
  }
  void pump().catch(() => {});

  return {
    ended,
    waitFor(predicate, timeoutMs = 3_000) {
      const existing = frames.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const waiter = { predicate, resolve, reject, timer: null };
        waiter.timer = setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index !== -1) waiters.splice(index, 1);
          reject(new Error('Timed out waiting for SSE event'));
        }, timeoutMs);
        waiters.push(waiter);
      });
    },
    async close() {
      await reader.cancel().catch(() => {});
    },
  };
}

beforeAll(async () => {
  await Promise.all([prisma.$connect(), redis.connect()]);
  trackingHub = await createTrackingHub({ prisma, redis, redisUrl: process.env.REDIS_URL, logger, refreshIntervalMs: 250 });
  secondHub = await createTrackingHub({ prisma, redis, redisUrl: process.env.REDIS_URL, logger, refreshIntervalMs: 250 });
  const first = await listen(createApp({ prisma, redis, trackingHub, publishTracking: publish }));
  const second = await listen(createApp({ prisma, redis, trackingHub: secondHub, publishTracking: publish }));
  firstServer = first.server;
  secondServer = second.server;
  firstUrl = first.url;
  secondUrl = second.url;
});

afterAll(async () => {
  await Promise.allSettled([trackingHub?.close(), secondHub?.close()]);
  for (const riderId of riderIds) {
    await redis.zrem(riderLocationsKey, riderId);
    await redis.del(riderHeartbeatKey(riderId), riderLastSeenKey(riderId));
  }
  if (orderIds.size) {
    const ids = [...orderIds];
    await prisma.paymentEvent.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.order.deleteMany({ where: { id: { in: ids } } });
  }
  if (userIds.size) await prisma.user.deleteMany({ where: { id: { in: [...userIds] } } });
  await Promise.all([
    ...(firstServer ? [new Promise((resolve) => firstServer.close(resolve))] : []),
    ...(secondServer ? [new Promise((resolve) => secondServer.close(resolve))] : []),
  ]);
  await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
});

describe('SSE tracking and ETA', () => {
  it('sends the initial snapshot and rejects missing or unrelated customer auth before streaming', async () => {
    const customer = await actor('CUSTOMER');
    const otherCustomer = await actor('CUSTOMER');
    const restaurant = await actor('RESTAURANT');
    const order = await createOrder(customer, restaurant, { status: 'PLACED', paymentStatus: 'PENDING' });

    const missing = await openEventStream(firstUrl, null, order.id);
    const invalid = await openEventStream(firstUrl, 'not-a-valid-token', order.id);
    const forbidden = await openEventStream(firstUrl, otherCustomer.token, order.id);
    expect(missing.status).toBe(401);
    expect(invalid.status).toBe(401);
    expect(missing.headers.get('content-type')).toContain('application/json');
    expect(forbidden.status).toBe(403);

    const response = await openEventStream(firstUrl, customer.token, order.id);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.headers.get('cache-control')).toBe('no-cache, no-transform');
    const events = createEventReader(response);
    const initial = await events.waitFor((frame) => frame.event === 'tracking.snapshot');
    expect(initial.data).toMatchObject({
      order_id: order.id, status: 'PLACED', rider_id: null, rider_online: null,
      location_status: 'unassigned', location: null, eta_seconds: null, eta_minutes: null,
    });
    await events.close();
  });

  it('broadcasts updates across API processes and recalculates ETA only for the assigned rider', async () => {
    const customer = await actor('CUSTOMER');
    const restaurant = await actor('RESTAURANT');
    const rider = await actor('RIDER', { activeAssignments: 1 });
    const unrelatedRider = await actor('RIDER');
    await updateRiderLocation(redis, rider.id, 31.25, 75.7);
    const order = await createOrder(customer, restaurant, { riderId: rider.id });

    const firstEvents = createEventReader(await openEventStream(firstUrl, customer.token, order.id));
    const secondEvents = createEventReader(await openEventStream(secondUrl, customer.token, order.id));
    const initial = await firstEvents.waitFor((frame) => frame.event === 'tracking.snapshot');
    await secondEvents.waitFor((frame) => frame.event === 'tracking.snapshot');
    expect(initial.data).toMatchObject({ rider_id: rider.id, rider_online: true, location_status: 'live' });
    const initialEta = initial.data.eta_seconds;

    await publish({ type: 'rider.location', riderId: unrelatedRider.id });
    const leaked = await firstEvents.waitFor((frame) => frame.event === 'tracking.location', 150).then(() => true, () => false);
    expect(leaked).toBe(false);
    const locationUpdate = await fetch(`${firstUrl}/api/riders/${rider.id}/location`, {
      method: 'POST', headers: { Authorization: `Bearer ${rider.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 31.26, lng: 75.71 }),
    });
    expect(locationUpdate.status).toBe(200);
    const firstUpdate = await firstEvents.waitFor((frame) => frame.event === 'tracking.location' && Math.abs(frame.data.location?.lat - 31.26) < 0.00001);
    const secondUpdate = await secondEvents.waitFor((frame) => frame.event === 'tracking.location' && Math.abs(frame.data.location?.lat - 31.26) < 0.00001);
    expect(firstUpdate.data.eta_seconds).not.toBe(initialEta);
    expect(secondUpdate.data.rider_id).toBe(rider.id);
    await Promise.all([firstEvents.close(), secondEvents.close()]);
  });

  it('notifies assignment and status, reflects heartbeat expiry, then closes on delivery', async () => {
    const customer = await actor('CUSTOMER');
    const restaurant = await actor('RESTAURANT');
    const rider = await actor('RIDER');
    const order = await createOrder(customer, restaurant);
    const events = createEventReader(await openEventStream(firstUrl, customer.token, order.id));
    await events.waitFor((frame) => frame.event === 'tracking.snapshot');

    await updateRiderLocation(redis, rider.id, 31.25, 75.7);
    const offer = await prisma.deliveryOffer.create({ data: { orderId: order.id, riderId: rider.id, expiresAt: new Date(Date.now() + 30_000) } });
    const assignment = await fetch(`${firstUrl}/api/riders/${rider.id}/offers/${offer.id}/accept`, {
      method: 'POST', headers: { Authorization: `Bearer ${rider.token}` },
    });
    expect(assignment.status).toBe(200);
    expect((await events.waitFor((frame) => frame.event === 'rider.assigned')).data.rider_id).toBe(rider.id);

    await redis.expire(riderHeartbeatKey(rider.id), 1);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const offline = await events.waitFor((frame) => frame.event === 'tracking.snapshot' && frame.data.rider_online === false);
    expect(offline.data).toMatchObject({ location_status: 'offline', eta_seconds: null });

    await updateRiderLocation(redis, rider.id, 31.251, 75.701);
    const pickedUp = await fetch(`${firstUrl}/api/orders/${order.id}/status`, {
      method: 'POST', headers: { Authorization: `Bearer ${rider.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'PICKED_UP' }),
    });
    expect(pickedUp.status).toBe(200);
    const statusEvent = await events.waitFor((frame) => frame.event === 'order.status' && frame.data.status === 'PICKED_UP');
    expect(statusEvent.data.eta_seconds).toBeGreaterThanOrEqual(0);

    const delivered = await fetch(`${firstUrl}/api/orders/${order.id}/status`, {
      method: 'POST', headers: { Authorization: `Bearer ${rider.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'DELIVERED' }),
    });
    expect(delivered.status).toBe(200);
    const terminal = await events.waitFor((frame) => frame.event === 'order.terminal');
    expect(terminal.data).toMatchObject({ status: 'DELIVERED', location: null, location_status: 'terminal', eta_seconds: 0 });
    await events.close();
  });

  it('allows admins, cleans disconnected streams and sends the latest state on reconnect', async () => {
    const customer = await actor('CUSTOMER');
    const admin = await actor('ADMIN');
    const restaurant = await actor('RESTAURANT');
    const order = await createOrder(customer, restaurant, { status: 'ACCEPTED' });
    const adminEvents = createEventReader(await openEventStream(secondUrl, admin.token, order.id));
    expect((await adminEvents.waitFor((frame) => frame.event === 'tracking.snapshot')).data.status).toBe('ACCEPTED');
    await adminEvents.close();

    const events = createEventReader(await openEventStream(firstUrl, customer.token, order.id));
    expect((await events.waitFor((frame) => frame.event === 'tracking.snapshot')).data.status).toBe('ACCEPTED');
    await events.close();
    const cleanupDeadline = Date.now() + 1_000;
    while (trackingHub.activeCount > 0 && Date.now() < cleanupDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(trackingHub.activeCount).toBe(0);

    const cancellationEvents = createEventReader(await openEventStream(firstUrl, customer.token, order.id));
    await cancellationEvents.waitFor((frame) => frame.event === 'tracking.snapshot');
    const cancellation = await fetch(`${firstUrl}/api/orders/${order.id}/status`, {
      method: 'POST', headers: { Authorization: `Bearer ${customer.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'CANCELLED' }),
    });
    expect(cancellation.status).toBe(200);
    const cancelled = await cancellationEvents.waitFor((frame) => frame.event === 'order.terminal');
    expect(cancelled.data.status).toBe('CANCELLED');
    await cancellationEvents.close();

    const reconnectEvents = createEventReader(await openEventStream(firstUrl, customer.token, order.id));
    const latest = await reconnectEvents.waitFor((frame) => frame.event === 'order.terminal');
    expect(latest.data).toMatchObject({ status: 'CANCELLED', eta_seconds: null, location: null });
    await reconnectEvents.close();
  });

  it('returns unavailable location data without fabricating coordinates when Redis is down', async () => {
    const customer = await actor('CUSTOMER');
    const restaurant = await actor('RESTAURANT');
    const rider = await actor('RIDER');
    const order = await createOrder(customer, restaurant, { riderId: rider.id });
    const unavailableRedis = {
      pipeline: () => ({
        geopos() { return this; }, exists() { return this; }, get() { return this; },
        exec: async () => { throw new Error('redis down'); },
      }),
    };
    await expect(getTrackingSnapshot(prisma, unavailableRedis, order.id, customer)).resolves.toMatchObject({
      rider_online: null, location_status: 'unavailable', location: null, eta_seconds: null,
    });
  });

  it('publishes a payment update after the webhook commits successfully', async () => {
    const customer = await actor('CUSTOMER');
    const restaurant = await actor('RESTAURANT');
    const order = await createOrder(customer, restaurant, { status: 'PLACED', paymentStatus: 'PENDING' });
    const events = createEventReader(await openEventStream(firstUrl, customer.token, order.id));
    await events.waitFor((frame) => frame.event === 'tracking.snapshot');

    const timestamp = Math.floor(Date.now() / 1_000);
    const body = JSON.stringify({ id: `evt_p8_${randomUUID()}`, type: 'payment.succeeded', data: { order_id: order.id, amount: 18.25 } });
    const signature = createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET).update(`${timestamp}.`).update(body).digest('hex');
    const payment = await fetch(`${firstUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Signature': `t=${timestamp},v1=${signature}` },
      body,
    });
    expect(payment.status).toBe(200);
    const updated = await events.waitFor((frame) => frame.event === 'order.payment');
    expect(updated.data.payment_status).toBe('SUCCEEDED');
    await events.close();
  });

  it('calculates Haversine distance and deterministic pre-pickup and post-pickup ETA', () => {
    const origin = { latitude: 0, longitude: 0 };
    expect(haversineDistanceKm(origin, { latitude: 0, longitude: 1 })).toBeCloseTo(111.2, 0);
    const common = { riderId: 'rider', riderOnline: true, riderLocation: { latitude: 0, longitude: 0.01 }, averageSpeedKmh: 25, roadDistanceMultiplier: 1.3 };
    const beforePickup = calculateEtaSeconds({ ...common, status: 'READY', restaurantLocation: origin, deliveryLocation: { latitude: 0, longitude: 0.02 } });
    const afterPickup = calculateEtaSeconds({ ...common, status: 'PICKED_UP', deliveryLocation: { latitude: 0, longitude: 0.02 } });
    expect(beforePickup).toBeGreaterThan(afterPickup);
    expect(calculateEtaSeconds({ status: 'DELIVERED' })).toBe(0);
    expect(calculateEtaSeconds({ ...common, status: 'CANCELLED' })).toBeNull();
    expect(calculateEtaSeconds({ ...common, status: 'READY', riderOnline: false })).toBeNull();
    expect(calculateEtaSeconds({ ...common, status: 'READY', riderLocation: null })).toBeNull();
  });

  it('closes active SSE streams when the tracking hub shuts down', async () => {
    const customer = await actor('CUSTOMER');
    const restaurant = await actor('RESTAURANT');
    const order = await createOrder(customer, restaurant, { status: 'ACCEPTED' });
    const events = createEventReader(await openEventStream(secondUrl, customer.token, order.id));
    await events.waitFor((frame) => frame.event === 'tracking.snapshot');

    await secondHub.close();
    await expect(events.ended).resolves.toBeUndefined();
    expect(secondHub.activeCount).toBe(0);
    await events.close();
  });
});
