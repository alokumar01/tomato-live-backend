import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../src/db.js';
import { createToken } from '../src/auth.js';
import { createApp } from '../src/app.js';

const createdUserIds = [];
const createdOrderIds = [];
const redis = { ping: async () => 'PONG' };
const app = createApp({ prisma, redis });

async function createActor(role) {
  const user = await prisma.user.create({
    data: { email: `p3-${role.toLowerCase()}-${randomUUID()}@example.invalid`, role },
  });
  createdUserIds.push(user.id);

  if (role === 'RESTAURANT') {
    await prisma.restaurant.create({ data: { id: user.id, latitude: 31.25, longitude: 75.7 } });
  }
  if (role === 'RIDER') {
    await prisma.rider.create({ data: { id: user.id, capacity: 2 } });
  }

  return { id: user.id, role, token: createToken(user) };
}

async function createOrder(customer, restaurant, key = `p3-${randomUUID()}`, overrides = {}) {
  const body = {
    restaurant_id: restaurant.id,
    total: 12.5,
    delivery_lat: 31.3,
    delivery_lng: 75.72,
    ...overrides,
  };
  const response = await request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${customer.token}`)
    .set('Idempotency-Key', key)
    .send(body);
  if (response.body.id) createdOrderIds.push(response.body.id);
  return { response, body, key };
}

async function markPaymentSucceeded(orderId) {
  return prisma.order.update({ where: { id: orderId }, data: { paymentStatus: 'SUCCEEDED' } });
}

async function updateStatus(actor, orderId, status) {
  return request(app)
    .post(`/api/orders/${orderId}/status`)
    .set('Authorization', `Bearer ${actor.token}`)
    .send({ status });
}

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  if (createdOrderIds.length) await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
  if (createdUserIds.length) await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.$disconnect();
});

describe('order management', () => {
  it('creates a placed unpaid order and stores its normalized total', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const { response } = await createOrder(customer, restaurant, undefined, { total: 12.5 });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      status: 'PLACED',
      payment_status: 'PENDING',
      total: 12.5,
      customer_id: customer.id,
      restaurant_id: restaurant.id,
    });
    const stored = await prisma.order.findUnique({ where: { id: response.body.id } });
    expect(stored.total.toFixed(2)).toBe('12.50');
  });

  it('requires an idempotency key and validates money and delivery coordinates', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const headers = { Authorization: `Bearer ${customer.token}` };

    const missingKey = await request(app).post('/api/orders').set(headers).send({
      restaurant_id: restaurant.id, total: 1, delivery_lat: 0, delivery_lng: 0,
    });
    expect(missingKey.status).toBe(400);
    expect(missingKey.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    for (const invalid of [
      { restaurant_id: restaurant.id, total: 0, delivery_lat: 0, delivery_lng: 0 },
      { restaurant_id: restaurant.id, total: 12.345, delivery_lat: 0, delivery_lng: 0 },
      { restaurant_id: restaurant.id, total: 1, delivery_lat: 91, delivery_lng: 0 },
      { restaurant_id: restaurant.id, total: 1, delivery_lat: 0, delivery_lng: -181 },
    ]) {
      const response = await request(app).post('/api/orders').set(headers).set('Idempotency-Key', `bad-${randomUUID()}`).send(invalid);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('replays an equivalent request with HTTP 200 and one database row', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const key = `replay-${randomUUID()}`;
    const first = await createOrder(customer, restaurant, key, { total: 12.5 });
    const replay = await createOrder(customer, restaurant, key, { total: 12.50 });

    expect(first.response.status).toBe(201);
    expect(replay.response.status).toBe(200);
    expect(replay.response.body.id).toBe(first.response.body.id);
    expect(await prisma.order.count({ where: { customerId: customer.id, idempotencyKey: key } })).toBe(1);
  });

  it('handles simultaneous equivalent requests using the database unique constraint', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const key = `race-${randomUUID()}`;
    const [left, right] = await Promise.all([
      createOrder(customer, restaurant, key),
      createOrder(customer, restaurant, key),
    ]);

    expect([left.response.status, right.response.status].sort()).toEqual([200, 201]);
    expect(left.response.body.id).toBe(right.response.body.id);
    expect(await prisma.order.count({ where: { customerId: customer.id, idempotencyKey: key } })).toBe(1);
  });

  it('rejects a different payload for the same customer and key', async () => {
    const customer = await createActor('CUSTOMER');
    const firstRestaurant = await createActor('RESTAURANT');
    const secondRestaurant = await createActor('RESTAURANT');
    const key = `conflict-${randomUUID()}`;
    const first = await createOrder(customer, firstRestaurant, key);
    const conflict = await createOrder(customer, secondRestaurant, key);

    expect(first.response.status).toBe(201);
    expect(conflict.response.status).toBe(409);
    expect(conflict.response.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('returns not found for a valid but nonexistent restaurant ID', async () => {
    const customer = await createActor('CUSTOMER');
    const { response } = await createOrder(customer, { id: randomUUID() });
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('RESTAURANT_NOT_FOUND');
  });

  it('scopes idempotency keys to each customer', async () => {
    const firstCustomer = await createActor('CUSTOMER');
    const secondCustomer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const key = `scoped-${randomUUID()}`;
    const first = await createOrder(firstCustomer, restaurant, key);
    const second = await createOrder(secondCustomer, restaurant, key);

    expect(first.response.status).toBe(201);
    expect(second.response.status).toBe(201);
    expect(second.response.body.id).not.toBe(first.response.body.id);
  });

  it('requires customer authentication and role for creation', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const body = { restaurant_id: restaurant.id, total: 2, delivery_lat: 0, delivery_lng: 0 };

    expect((await request(app).post('/api/orders').set('Idempotency-Key', randomUUID()).send(body)).status).toBe(401);
    expect((await request(app).post('/api/orders').set('Authorization', `Bearer ${restaurant.token}`).set('Idempotency-Key', randomUUID()).send(body)).status).toBe(403);
    expect(customer.id).toBeTruthy();
  });

  it('allows authorized order reads and blocks unrelated actors', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const rider = await createActor('RIDER');
    const admin = await createActor('ADMIN');
    const unrelatedCustomer = await createActor('CUSTOMER');
    const { response } = await createOrder(customer, restaurant);
    const orderId = response.body.id;
    await prisma.order.update({ where: { id: orderId }, data: { assignedRiderId: rider.id } });

    for (const actor of [customer, restaurant, rider, admin]) {
      expect((await request(app).get(`/api/orders/${orderId}`).set('Authorization', `Bearer ${actor.token}`)).status).toBe(200);
    }
    const denied = await request(app).get(`/api/orders/${orderId}`).set('Authorization', `Bearer ${unrelatedCustomer.token}`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');
  });

  it('requires successful payment before restaurant acceptance', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const { response } = await createOrder(customer, restaurant);
    const acceptance = await updateStatus(restaurant, response.body.id, 'ACCEPTED');

    expect(acceptance.status).toBe(409);
    expect(acceptance.body.error.code).toBe('PAYMENT_REQUIRED');
    expect((await prisma.order.findUnique({ where: { id: response.body.id } })).status).toBe('PLACED');
  });

  it('accepts a fixture with successful payment and enforces the next transition', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const { response } = await createOrder(customer, restaurant);
    await markPaymentSucceeded(response.body.id);

    const accepted = await updateStatus(restaurant, response.body.id, 'ACCEPTED');
    expect(accepted.status).toBe(200);
    expect(accepted.body.status).toBe('ACCEPTED');
    expect(accepted.body.accepted_at).toBeTruthy();

    const ready = await updateStatus(restaurant, response.body.id, 'READY');
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe('READY');
    expect(ready.body.ready_at).toBeTruthy();
  });

  it('rejects illegal and unauthorized state transitions', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const otherRestaurant = await createActor('RESTAURANT');
    const { response } = await createOrder(customer, restaurant);

    expect((await updateStatus(restaurant, response.body.id, 'READY')).status).toBe(409);
    expect((await updateStatus(otherRestaurant, response.body.id, 'ACCEPTED')).status).toBe(403);
  });

  it('does not let an unassigned rider pick up an order', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const rider = await createActor('RIDER');
    const { response } = await createOrder(customer, restaurant);
    await markPaymentSucceeded(response.body.id);
    await updateStatus(restaurant, response.body.id, 'ACCEPTED');
    await updateStatus(restaurant, response.body.id, 'READY');

    const pickup = await updateStatus(rider, response.body.id, 'PICKED_UP');
    expect(pickup.status).toBe(403);
    expect(pickup.body.error.code).toBe('FORBIDDEN');
  });

  it('allows the assigned rider to pick up and deliver a ready order', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const rider = await createActor('RIDER');
    const { response } = await createOrder(customer, restaurant);
    await markPaymentSucceeded(response.body.id);
    await prisma.order.update({ where: { id: response.body.id }, data: { assignedRiderId: rider.id } });
    await updateStatus(restaurant, response.body.id, 'ACCEPTED');
    await updateStatus(restaurant, response.body.id, 'READY');

    const pickedUp = await updateStatus(rider, response.body.id, 'PICKED_UP');
    expect(pickedUp.status).toBe(200);
    expect(pickedUp.body.picked_up_at).toBeTruthy();
    const delivered = await updateStatus(rider, response.body.id, 'DELIVERED');
    expect(delivered.status).toBe(200);
    expect(delivered.body.status).toBe('DELIVERED');
    expect(delivered.body.delivered_at).toBeTruthy();
    expect((await updateStatus(customer, response.body.id, 'CANCELLED')).status).toBe(409);
  });

  it('allows cancellation before pickup and rejects cancellation after a terminal state', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const { response } = await createOrder(customer, restaurant);

    const cancelled = await updateStatus(customer, response.body.id, 'CANCELLED');
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(cancelled.body.cancelled_at).toBeTruthy();
    const again = await updateStatus(customer, response.body.id, 'CANCELLED');
    expect(again.status).toBe(409);
  });

  it('allows only one concurrent restaurant state update', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const { response } = await createOrder(customer, restaurant);
    await markPaymentSucceeded(response.body.id);

    const results = await Promise.all([
      updateStatus(restaurant, response.body.id, 'ACCEPTED'),
      updateStatus(restaurant, response.body.id, 'ACCEPTED'),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect((await prisma.order.findUnique({ where: { id: response.body.id } })).status).toBe('ACCEPTED');
  });
});
