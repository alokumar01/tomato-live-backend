import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { prisma } from '../src/db.js';
import { createToken } from '../src/auth.js';
import { createApp } from '../src/app.js';

const userIds = [];
const orderIds = [];
const redis = { ping: async () => 'PONG' };

async function createActor(role) {
  const user = await prisma.user.create({ data: { email: `p9-${role.toLowerCase()}-${randomUUID()}@example.invalid`, role } });
  userIds.push(user.id);
  if (role === 'RESTAURANT') await prisma.restaurant.create({ data: { id: user.id, latitude: 31.25, longitude: 75.7 } });
  return { id: user.id, role, token: createToken(user) };
}

async function createOrder(customer, restaurant, status = 'PLACED') {
  const order = await prisma.order.create({ data: {
    customerId: customer.id, restaurantId: restaurant.id, status, paymentStatus: 'PENDING',
    total: '15.00', deliveryLatitude: 31.26, deliveryLongitude: 75.71,
    idempotencyKey: randomUUID(), requestFingerprint: 'c'.repeat(64),
  } });
  orderIds.push(order.id);
  return order;
}

beforeAll(async () => prisma.$connect());
afterAll(async () => {
  if (orderIds.length) await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

describe('order support function calling', () => {
  it('executes only the three allowlisted read tools and returns DB grounded facts', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const order = await createOrder(customer, restaurant);
    const provider = { generate: vi.fn()
      .mockResolvedValueOnce({
        functionCalls: [
          { name: 'get_order_status', args: {} },
          { name: 'get_tracking_info', args: {} },
          { name: 'classify_delay', args: {} },
        ],
        candidates: [{ content: { role: 'model', parts: [{ text: 'tool request' }] } }],
      })
      .mockResolvedValueOnce({ text: 'Payment is still pending, so restaurant preparation has not started.' }),
    };
    const app = createApp({ prisma, redis, supportProvider: provider });

    const response = await request(app).post('/api/support/ask')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ order_id: order.id, question: 'Why is my order late?' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      order_id: order.id,
      mode: 'gemini_function_calling',
      facts: {
        get_order_status: { status: 'PLACED', payment_status: 'PENDING' },
        get_tracking_info: { location_status: 'unassigned', eta_minutes: null },
        classify_delay: { classification: 'payment_pending' },
      },
      tools_used: ['get_order_status', 'get_tracking_info', 'classify_delay'],
      model_tools_called: ['get_order_status', 'get_tracking_info', 'classify_delay'],
    });
    expect(provider.generate).toHaveBeenCalledTimes(2);
    expect(provider.generate.mock.calls[0][1]).toBe(true);
    expect(provider.generate.mock.calls[1][1]).toBe(false);
  });

  it('rejects a different customer before invoking the provider', async () => {
    const owner = await createActor('CUSTOMER');
    const other = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const order = await createOrder(owner, restaurant);
    const provider = { generate: vi.fn() };
    const app = createApp({ prisma, redis, supportProvider: provider });

    const response = await request(app).post('/api/support/ask')
      .set('Authorization', `Bearer ${other.token}`)
      .send({ order_id: order.id, question: 'Where is my order?' });

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it('labels a deterministic fallback when provider credentials are unavailable', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const order = await createOrder(customer, restaurant);
    const app = createApp({ prisma, redis });

    const response = await request(app).post('/api/support/ask')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ order_id: order.id, question: 'Where is my order?' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ mode: 'deterministic_fallback', fallback_reason: 'api_key_missing' });
    expect(response.body.answer).toContain('status is PLACED');
  });

  it('rejects model supplied tool arguments and labels the fallback', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const order = await createOrder(customer, restaurant);
    const provider = { generate: vi.fn().mockResolvedValue({
      functionCalls: [{ name: 'get_order_status', args: { order_id: randomUUID() } }],
      candidates: [{ content: { role: 'model', parts: [{ text: 'invalid tool request' }] } }],
    }) };
    const app = createApp({ prisma, redis, supportProvider: provider });

    const response = await request(app).post('/api/support/ask')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ order_id: order.id, question: 'Where is my order?' });

    expect(response.status).toBe(200);
    expect(response.body.mode).toBe('deterministic_fallback');
    expect(response.body.fallback_reason).toBe('provider_unavailable');
    expect(response.body.facts.get_order_status.status).toBe('PLACED');
  });

  it('labels provider timeouts and still returns current facts', async () => {
    const customer = await createActor('CUSTOMER');
    const restaurant = await createActor('RESTAURANT');
    const order = await createOrder(customer, restaurant);
    const provider = { generate: vi.fn().mockRejectedValue(new Error('request timeout')) };
    const app = createApp({ prisma, redis, supportProvider: provider });

    const response = await request(app).post('/api/support/ask')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ order_id: order.id, question: 'Where is my order?' });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ mode: 'deterministic_fallback', fallback_reason: 'timeout' });
    expect(response.body.facts.get_order_status.status).toBe('PLACED');
  });
});
