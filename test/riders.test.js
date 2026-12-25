import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../src/db.js';
import { redis } from '../src/redis.js';
import { createToken } from '../src/auth.js';
import { createApp } from '../src/app.js';
import {
  findNearbyOnlineRiders,
  getRiderLocation,
  isRiderOnline,
  riderHeartbeatKey,
  riderLastSeenKey,
  riderLocationsKey,
  updateRiderLocation,
} from '../src/modules/riders/rider.service.js';

const createdUserIds = [];
const riderIdsToClean = new Set();
const app = createApp({ prisma, redis });

async function createRider() {
  const user = await prisma.user.create({
    data: { email: `p5-rider-${randomUUID()}@example.invalid`, role: 'RIDER' },
  });
  createdUserIds.push(user.id);
  riderIdsToClean.add(user.id);
  await prisma.rider.create({ data: { id: user.id, capacity: 2 } });
  return { id: user.id, role: 'RIDER', token: createToken(user) };
}

async function postLocation(actor, riderId, body) {
  return request(app)
    .post(`/api/riders/${riderId}/location`)
    .set('Authorization', `Bearer ${actor.token}`)
    .send(body);
}

beforeAll(async () => {
  await prisma.$connect();
  await redis.connect();
});

afterEach(async () => {
  for (const riderId of riderIdsToClean) {
    await redis.zrem(riderLocationsKey, riderId);
    await redis.del(riderHeartbeatKey(riderId), riderLastSeenKey(riderId));
  }
  riderIdsToClean.clear();
});

afterAll(async () => {
  if (createdUserIds.length) await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
});

describe('rider locations and Redis heartbeat', () => {
  it('stores an authenticated rider location and updates one GEO member', async () => {
    const rider = await createRider();
    const first = await postLocation(rider, rider.id, { lat: 31.25, lng: 75.7 });
    const second = await postLocation(rider, rider.id, { lat: 31.26, lng: 75.71 });

    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ rider_id: rider.id, online: true, lat: 31.25, lng: 75.7 });
    expect(second.status).toBe(200);
    // Other Vitest files can write to this shared Redis set concurrently; assert this rider's member instead of global cardinality.
    expect(await redis.zscore(riderLocationsKey, rider.id)).not.toBeNull();
    const stored = await getRiderLocation(redis, rider.id);
    expect(stored).toMatchObject({ riderId: rider.id, online: true });
    expect(stored.latitude).toBeCloseTo(31.26, 4);
    expect(stored.longitude).toBeCloseTo(75.71, 4);
  });

  it('rejects invalid coordinates, missing authentication, wrong role and another rider ID', async () => {
    const rider = await createRider();
    const otherRider = await createRider();
    const restaurantUser = await prisma.user.create({
      data: { email: `p5-restaurant-${randomUUID()}@example.invalid`, role: 'RESTAURANT' },
    });
    createdUserIds.push(restaurantUser.id);
    const restaurant = { id: restaurantUser.id, role: 'RESTAURANT', token: createToken(restaurantUser) };

    expect((await request(app).post(`/api/riders/${rider.id}/location`).send({ lat: 0, lng: 0 })).status).toBe(401);
    expect((await postLocation(restaurant, rider.id, { lat: 0, lng: 0 })).status).toBe(403);
    expect((await postLocation(rider, otherRider.id, { lat: 0, lng: 0 })).status).toBe(403);

    for (const body of [
      { lat: 85.1, lng: 0 },
      { lat: -85.1, lng: 0 },
      { lat: 0, lng: 180.1 },
      { lat: '31.2', lng: 75.7 },
    ]) {
      const invalid = await postLocation(rider, rider.id, body);
      expect(invalid.status).toBe(400);
      expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('creates and refreshes a heartbeat with a 60 second TTL', async () => {
    const rider = await createRider();
    await updateRiderLocation(redis, rider.id, 31, 75);
    const firstTtl = await redis.ttl(riderHeartbeatKey(rider.id));
    expect(firstTtl).toBeGreaterThan(55);
    expect(firstTtl).toBeLessThanOrEqual(60);

    await redis.expire(riderHeartbeatKey(rider.id), 2);
    await updateRiderLocation(redis, rider.id, 31.1, 75.1);
    const refreshedTtl = await redis.ttl(riderHeartbeatKey(rider.id));
    expect(refreshedTtl).toBeGreaterThan(55);
    expect(refreshedTtl).toBeLessThanOrEqual(60);
    expect(await isRiderOnline(redis, rider.id)).toBe(true);
  });

  it('filters an expired heartbeat but keeps GEO coordinates, then brings the rider online on a new ping', async () => {
    const rider = await createRider();
    await updateRiderLocation(redis, rider.id, 0, 0);
    const lastSeen = await redis.get(riderLastSeenKey(rider.id));
    await redis.expire(riderHeartbeatKey(rider.id), 1);
    await new Promise((resolve) => setTimeout(resolve, 1100));

    expect(await isRiderOnline(redis, rider.id)).toBe(false);
    expect(await redis.geopos(riderLocationsKey, rider.id)).not.toBeNull();
    expect(await findNearbyOnlineRiders(redis, 0, 0, 1)).toEqual([]);
    expect(await getRiderLocation(redis, rider.id)).toMatchObject({
      online: false, latitude: null, longitude: null, lastSeenAt: new Date(Number(lastSeen)).toISOString(),
    });

    await updateRiderLocation(redis, rider.id, 0, 0.002);
    expect(await isRiderOnline(redis, rider.id)).toBe(true);
    expect((await findNearbyOnlineRiders(redis, 0, 0, 1)).map((candidate) => candidate.riderId)).toContain(rider.id);
  });

  it('returns nearby online riders by ascending distance and excludes riders outside the radius', async () => {
    const center = await createRider();
    const close = await createRider();
    const farther = await createRider();
    const outside = await createRider();
    await updateRiderLocation(redis, center.id, 0, 0);
    await updateRiderLocation(redis, close.id, 0, 0.01);
    await updateRiderLocation(redis, farther.id, 0.02, 0);
    await updateRiderLocation(redis, outside.id, 0, 0.1);

    const results = await findNearbyOnlineRiders(redis, 0, 0, 5);
    expect(results.map((candidate) => candidate.riderId)).toEqual([center.id, close.id, farther.id]);
    expect(results.map((candidate) => candidate.distanceKm)).toEqual([...results.map((candidate) => candidate.distanceKm)].sort((a, b) => a - b));
    expect(results.every((candidate) => candidate.lastSeenAt)).toBe(true);
  });

  it('initializes evaluator riders at supplied coordinates and reports Redis failure instead of success', async () => {
    const evalApp = createApp({ prisma, redis }, { enableEvalEndpoints: true });
    const response = await request(evalApp).post('/api/eval/actors').send({
      riders: 2, restaurants: 0, customers: 0, near: { lat: 31.25, lng: 75.7 }, rider_capacity: 2,
    });
    expect(response.status).toBe(201);
    for (const rider of response.body.riders) {
      riderIdsToClean.add(rider.id);
      createdUserIds.push(rider.id);
      const location = await getRiderLocation(redis, rider.id);
      expect(location.online).toBe(true);
      expect(location.latitude).toBeCloseTo(31.25, 4);
      expect(location.longitude).toBeCloseTo(75.7, 4);
    }

    const failingRedis = {
      ...redis,
      multi() {
        const transaction = {
          geoadd() { return transaction; },
          set() { return transaction; },
          exec: async () => [[new Error('redis failed'), null]],
        };
        return transaction;
      },
    };
    const failingPrisma = {
      $transaction: (callback) => callback({
        user: { createMany: async () => ({ count: 1 }) },
        rider: { createMany: async () => ({ count: 1 }) },
        restaurant: { createMany: async () => ({ count: 0 }) },
      }),
    };
    const failedApp = createApp({ prisma: failingPrisma, redis: failingRedis }, { enableEvalEndpoints: true });
    const failure = await request(failedApp).post('/api/eval/actors').send({
      riders: 1, restaurants: 0, customers: 0, near: { lat: 31.25, lng: 75.7 }, rider_capacity: 2,
    });
    expect(failure.status).toBe(503);
    expect(failure.body.error.code).toBe('REDIS_UNAVAILABLE');
  });
});
