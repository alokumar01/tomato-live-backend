import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../src/db.js';
import { redis } from '../src/redis.js';
import { createToken } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { createDispatchQueue } from '../src/queues/dispatch.queue.js';
import { startDispatchWorker } from '../src/modules/dispatch/dispatch.worker.js';
import { acceptOffer, dispatchOrder, expireOffer, reconcileDispatch } from '../src/modules/dispatch/dispatch.service.js';
import { updateRiderLocation, riderHeartbeatKey, riderLastSeenKey, riderLocationsKey } from '../src/modules/riders/rider.service.js';

const userIds = new Set();
const orderIds = new Set();
const redisRiderIds = new Set();
const queueName = `tomato-test-${randomUUID()}`;
let queue;
let queueConnection;
let workerHandle;

async function actor(role, { capacity = 2, lat = 31.25, lng = 75.7 } = {}) {
  const user = await prisma.user.create({ data: { email: `p67-${role.toLowerCase()}-${randomUUID()}@example.invalid`, role } });
  userIds.add(user.id);
  if (role === 'RESTAURANT') await prisma.restaurant.create({ data: { id: user.id, latitude: lat, longitude: lng } });
  if (role === 'RIDER') {
    await prisma.rider.create({ data: { id: user.id, capacity } });
    redisRiderIds.add(user.id);
  }
  return { id: user.id, role, token: createToken(user) };
}

async function readyOrder(restaurant, customer) {
  const order = await prisma.order.create({
    data: {
      restaurantId: restaurant.id,
      customerId: customer.id,
      total: '12.50',
      deliveryLatitude: 31.26,
      deliveryLongitude: 75.71,
      idempotencyKey: randomUUID(),
      requestFingerprint: 'a'.repeat(64),
      paymentStatus: 'SUCCEEDED',
      status: 'READY',
      readyAt: new Date(),
    },
  });
  orderIds.add(order.id);
  return order;
}

async function online(rider, lat = 31.25, lng = 75.7) {
  await updateRiderLocation(redis, rider.id, lat, lng);
}

async function waitForOffer(riderId, timeoutMs = 5_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const offer = await prisma.deliveryOffer.findFirst({ where: { riderId, status: 'PENDING', expiresAt: { gt: new Date() } } });
    if (offer) return offer;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Timed out waiting for delivery offer');
}

beforeAll(async () => {
  await Promise.all([prisma.$connect(), redis.connect()]);
  ({ queue, connection: queueConnection } = createDispatchQueue(process.env.REDIS_URL, queueName));
  await queue.waitUntilReady();
});

afterEach(async () => {
  if (workerHandle) {
    await workerHandle.close();
    workerHandle = undefined;
  }
  if (orderIds.size) await prisma.order.deleteMany({ where: { id: { in: [...orderIds] } } });
  orderIds.clear();
  if (userIds.size) await prisma.user.deleteMany({ where: { id: { in: [...userIds] } } });
  userIds.clear();
  for (const riderId of redisRiderIds) {
    await redis.zrem(riderLocationsKey, riderId);
    await redis.del(riderHeartbeatKey(riderId), riderLastSeenKey(riderId));
  }
  redisRiderIds.clear();
  await queue.drain(true);
});

afterAll(async () => {
  if (workerHandle) await workerHandle.close();
  if (queue) await queue.close();
  if (queueConnection) await queueConnection.quit();
  await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
});

describe('dispatch offers and rider assignment', () => {
  it('publishes READY work to BullMQ and lets the worker offer the nearest online rider', async () => {
    const restaurant = await actor('RESTAURANT');
    const customer = await actor('CUSTOMER');
    const nearest = await actor('RIDER');
    const farther = await actor('RIDER');
    const offline = await actor('RIDER');
    await online(farther, 31.25, 75.72);
    await online(nearest, 31.25, 75.701);
    const order = await readyOrder(restaurant, customer);
    const app = createApp({ prisma, redis, dispatchQueue: queue });
    await prisma.order.update({ where: { id: order.id }, data: { status: 'ACCEPTED', readyAt: null } });
    const readyResponse = await request(app).post(`/api/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${createToken(await prisma.user.findUnique({ where: { id: restaurant.id } }))}`)
      .send({ status: 'READY' });
    expect(readyResponse.status).toBe(200);
    workerHandle = startDispatchWorker({ prisma, redis, queue, queueName, concurrency: 2 });

    const offer = await waitForOffer(nearest.id);
    expect(offer.orderId).toBe(order.id);
    expect(await prisma.deliveryOffer.count({ where: { orderId: order.id, status: 'PENDING' } })).toBe(1);
    expect(await prisma.deliveryOffer.count({ where: { riderId: offline.id } })).toBe(0);
    expect(offer.expiresAt.getTime() - offer.createdAt.getTime()).toBe(30_000);
  });

  it('returns the exact offers shape and rejects a different rider before accepting', async () => {
    const restaurant = await actor('RESTAURANT');
    const customer = await actor('CUSTOMER');
    const rider = await actor('RIDER');
    const other = await actor('RIDER');
    await online(rider);
    await online(other, 31.25, 75.701);
    const order = await readyOrder(restaurant, customer);
    const offer = await dispatchOrder(prisma, redis, queue, order.id);
    const app = createApp({ prisma, redis, dispatchQueue: queue });

    const offers = await request(app).get(`/api/riders/${rider.id}/offers`).set('Authorization', `Bearer ${rider.token}`);
    expect(offers.status).toBe(200);
    expect(offers.body).toEqual({ offers: [{ offer_id: offer.id, order_id: order.id }] });
    const wrongOwner = await request(app).post(`/api/riders/${other.id}/offers/${offer.id}/accept`).set('Authorization', `Bearer ${other.token}`);
    expect(wrongOwner.status).toBe(403);
    expect((await prisma.order.findUnique({ where: { id: order.id } })).assignedRiderId).toBeNull();
  });

  it('serializes duplicate dispatch and concurrent accepts into one assignment and one capacity slot', async () => {
    const restaurant = await actor('RESTAURANT');
    const customer = await actor('CUSTOMER');
    const rider = await actor('RIDER', { capacity: 1 });
    await online(rider);
    const order = await readyOrder(restaurant, customer);

    await Promise.all([dispatchOrder(prisma, redis, queue, order.id), dispatchOrder(prisma, redis, queue, order.id)]);
    const offer = await prisma.deliveryOffer.findFirst({ where: { orderId: order.id, status: 'PENDING' } });
    const accepted = await Promise.allSettled([
      acceptOffer(prisma, redis, rider.id, offer.id),
      acceptOffer(prisma, redis, rider.id, offer.id),
    ]);
    expect(accepted.filter((item) => item.status === 'fulfilled')).toHaveLength(2);
    expect(accepted.map((item) => item.value.duplicate).sort()).toEqual([false, true]);
    expect((await prisma.order.findUnique({ where: { id: order.id } })).assignedRiderId).toBe(rider.id);
    expect((await prisma.rider.findUnique({ where: { id: rider.id } })).activeAssignments).toBe(1);
    expect(await prisma.deliveryOffer.count({ where: { orderId: order.id, status: 'ACCEPTED' } })).toBe(1);
    await redis.del(riderHeartbeatKey(rider.id));
    const duplicateAfterOffline = await acceptOffer(prisma, redis, rider.id, offer.id);
    expect(duplicateAfterOffline.duplicate).toBe(true);
  });

  it('does not reserve beyond rider capacity across simultaneous orders and skips an offline rider', async () => {
    const restaurant = await actor('RESTAURANT');
    const customer = await actor('CUSTOMER');
    const rider = await actor('RIDER', { capacity: 1 });
    const offline = await actor('RIDER', { capacity: 2 });
    await online(rider);
    const first = await readyOrder(restaurant, customer);
    const second = await readyOrder(restaurant, customer);
    const results = await Promise.allSettled([
      dispatchOrder(prisma, redis, queue, first.id),
      dispatchOrder(prisma, redis, queue, second.id),
    ]);
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((item) => item.status === 'rejected')).toHaveLength(1);
    expect(await prisma.deliveryOffer.count({ where: { riderId: rider.id, status: 'PENDING' } })).toBe(1);
    expect(await prisma.deliveryOffer.count({ where: { riderId: offline.id } })).toBe(0);
  });

  it('keeps two slots as the limit when three orders compete for a capacity-two rider', async () => {
    const restaurant = await actor('RESTAURANT');
    const customer = await actor('CUSTOMER');
    const rider = await actor('RIDER', { capacity: 2 });
    await online(rider);
    const orders = await Promise.all([readyOrder(restaurant, customer), readyOrder(restaurant, customer), readyOrder(restaurant, customer)]);
    const results = await Promise.allSettled(orders.map((order) => dispatchOrder(prisma, redis, queue, order.id)));

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(2);
    expect(await prisma.deliveryOffer.count({ where: { riderId: rider.id, status: 'PENDING', expiresAt: { gt: new Date() } } })).toBe(2);
    expect((await prisma.rider.findUnique({ where: { id: rider.id } })).activeAssignments).toBe(0);
  });

  it('rejects late acceptance and expires the offer even before a delayed job runs', async () => {
    const restaurant = await actor('RESTAURANT');
    const customer = await actor('CUSTOMER');
    const rider = await actor('RIDER');
    await online(rider);
    const order = await readyOrder(restaurant, customer);
    const offer = await dispatchOrder(prisma, redis, queue, order.id);
    await prisma.deliveryOffer.update({ where: { id: offer.id }, data: { expiresAt: new Date(Date.now() - 1) } });

    await expect(acceptOffer(prisma, redis, rider.id, offer.id)).rejects.toMatchObject({ code: 'OFFER_EXPIRED' });
    expect((await prisma.deliveryOffer.findUnique({ where: { id: offer.id } })).status).toBe('EXPIRED');
    expect((await prisma.order.findUnique({ where: { id: order.id } })).assignedRiderId).toBeNull();
    expect((await prisma.rider.findUnique({ where: { id: rider.id } })).activeAssignments).toBe(0);
  });

  it('offers to the next rider after expiry and returns a no-rider retry when nobody is eligible', async () => {
    const restaurant = await actor('RESTAURANT');
    const customer = await actor('CUSTOMER');
    const firstRider = await actor('RIDER');
    const nextRider = await actor('RIDER');
    await online(firstRider, 31.25, 75.7);
    await online(nextRider, 31.25, 75.701);
    const order = await readyOrder(restaurant, customer);
    const firstOffer = await dispatchOrder(prisma, redis, queue, order.id);
    await prisma.deliveryOffer.update({ where: { id: firstOffer.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    await expireOffer(prisma, queue, firstOffer.id);
    const nextOffer = await dispatchOrder(prisma, redis, queue, order.id);
    expect(nextOffer.riderId).toBe(nextRider.id);

    const farRestaurant = await actor('RESTAURANT', { lat: -30, lng: -100 });
    const outOfRangeOrder = await readyOrder(farRestaurant, customer);
    await expect(dispatchOrder(prisma, redis, queue, outOfRangeOrder.id)).rejects.toMatchObject({ code: 'NO_RIDER_AVAILABLE' });
    const retryState = await prisma.order.findUnique({ where: { id: outOfRangeOrder.id }, select: { dispatchAttemptCount: true, dispatchNextAttemptAt: true } });
    expect(retryState.dispatchAttemptCount).toBe(1);
    expect(retryState.dispatchNextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 25_000);
  });

  it('serializes acceptance against cancellation and releases capacity only when assigned', async () => {
    const restaurant = await actor('RESTAURANT');
    const customer = await actor('CUSTOMER');
    const rider = await actor('RIDER');
    await online(rider);
    const order = await readyOrder(restaurant, customer);
    const offer = await dispatchOrder(prisma, redis, queue, order.id);
    const app = createApp({ prisma, redis, dispatchQueue: queue });
    const [acceptResult, cancelResult] = await Promise.allSettled([
      acceptOffer(prisma, redis, rider.id, offer.id),
      request(app).post(`/api/orders/${order.id}/status`).set('Authorization', `Bearer ${customer.token}`).send({ status: 'CANCELLED' }),
    ]);
    expect(acceptResult.status === 'fulfilled' || cancelResult.status === 'fulfilled').toBe(true);

    const finalOrder = await prisma.order.findUnique({ where: { id: order.id } });
    const finalOffer = await prisma.deliveryOffer.findUnique({ where: { id: offer.id } });
    const finalRider = await prisma.rider.findUnique({ where: { id: rider.id } });
    if (finalOrder.status === 'CANCELLED') {
      expect(finalOrder.assignedRiderId).toBeNull();
      expect(finalOffer.status).toBe('CANCELLED');
      expect(finalRider.activeAssignments).toBe(0);
    } else {
      expect(finalOrder.assignedRiderId).toBe(rider.id);
      expect(finalOffer.status).toBe('ACCEPTED');
      expect(finalRider.activeAssignments).toBe(1);
    }
  });

  it('reconciles a READY order whose initial queue publication was missed', async () => {
    const restaurant = await actor('RESTAURANT');
    const customer = await actor('CUSTOMER');
    const order = await readyOrder(restaurant, customer);
    const result = await reconcileDispatch(prisma, queue);
    const queued = await queue.getJobs(['waiting', 'delayed']);

    expect(result.ready).toBeGreaterThanOrEqual(1);
    expect(queued.some((job) => job.name === 'dispatch-order' && job.data.orderId === order.id)).toBe(true);
  });

  it('cancels pending offers and releases assigned capacity on cancellation and delivery', async () => {
    const restaurant = await actor('RESTAURANT');
    const customer = await actor('CUSTOMER');
    const rider = await actor('RIDER');
    await online(rider);
    const order = await readyOrder(restaurant, customer);
    const offer = await dispatchOrder(prisma, redis, queue, order.id);
    await acceptOffer(prisma, redis, rider.id, offer.id);
    const app = createApp({ prisma, redis, dispatchQueue: queue });
    const cancelled = await request(app).post(`/api/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${customer.token}`).send({ status: 'CANCELLED' });
    expect(cancelled.status).toBe(200);
    expect((await prisma.rider.findUnique({ where: { id: rider.id } })).activeAssignments).toBe(0);

    const secondOrder = await readyOrder(restaurant, customer);
    const secondOffer = await dispatchOrder(prisma, redis, queue, secondOrder.id);
    await acceptOffer(prisma, redis, rider.id, secondOffer.id);
    const pickedUp = await request(app).post(`/api/orders/${secondOrder.id}/status`)
      .set('Authorization', `Bearer ${rider.token}`).send({ status: 'PICKED_UP' });
    const delivered = await request(app).post(`/api/orders/${secondOrder.id}/status`)
      .set('Authorization', `Bearer ${rider.token}`).send({ status: 'DELIVERED' });
    expect(pickedUp.status).toBe(200);
    expect(delivered.status).toBe(200);
    expect((await prisma.rider.findUnique({ where: { id: rider.id } })).activeAssignments).toBe(0);
  });

  it('does not expire an accepted offer when the delayed expiration job runs', async () => {
    const restaurant = await actor('RESTAURANT');
    const customer = await actor('CUSTOMER');
    const rider = await actor('RIDER');
    await online(rider);
    const order = await readyOrder(restaurant, customer);
    const offer = await dispatchOrder(prisma, redis, queue, order.id);
    await acceptOffer(prisma, redis, rider.id, offer.id);
    await prisma.deliveryOffer.update({ where: { id: offer.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    await expireOffer(prisma, queue, offer.id);

    expect((await prisma.deliveryOffer.findUnique({ where: { id: offer.id } })).status).toBe('ACCEPTED');
    expect((await prisma.rider.findUnique({ where: { id: rider.id } })).activeAssignments).toBe(1);
  });

  it('serializes acceptance versus expiry and leaves the offer in one terminal state', async () => {
    const restaurant = await actor('RESTAURANT');
    const customer = await actor('CUSTOMER');
    const rider = await actor('RIDER');
    await online(rider);
    const order = await readyOrder(restaurant, customer);
    const offer = await dispatchOrder(prisma, redis, queue, order.id);
    await prisma.deliveryOffer.update({ where: { id: offer.id }, data: { expiresAt: new Date(Date.now() - 1) } });

    await Promise.allSettled([
      acceptOffer(prisma, redis, rider.id, offer.id),
      expireOffer(prisma, queue, offer.id),
    ]);
    const finalOffer = await prisma.deliveryOffer.findUnique({ where: { id: offer.id } });
    const finalOrder = await prisma.order.findUnique({ where: { id: order.id } });
    expect(finalOffer.status).toBe('EXPIRED');
    expect(finalOrder.assignedRiderId).toBeNull();
    expect((await prisma.rider.findUnique({ where: { id: rider.id } })).activeAssignments).toBe(0);
  });
});
