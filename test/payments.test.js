import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../src/db.js';
import { createToken } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { verifyWebhookSignature } from '../src/modules/payments/payment.controller.js';

const createdUserIds = [];
const createdOrderIds = [];
const app = createApp({ prisma, redis: { ping: async () => 'PONG' } });
const secret = process.env.PAYMENT_WEBHOOK_SECRET;

async function createActor(role) {
  const user = await prisma.user.create({
    data: { email: `p4-${role.toLowerCase()}-${randomUUID()}@example.invalid`, role },
  });
  createdUserIds.push(user.id);
  if (role === 'RESTAURANT') {
    await prisma.restaurant.create({ data: { id: user.id, latitude: 31, longitude: 75 } });
  }
  return { id: user.id, role, token: createToken(user) };
}

async function createOrder(total = 12.5) {
  const customer = await createActor('CUSTOMER');
  const restaurant = await createActor('RESTAURANT');
  const response = await request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${customer.token}`)
    .set('Idempotency-Key', `p4-${randomUUID()}`)
    .send({ restaurant_id: restaurant.id, total, delivery_lat: 31.2, delivery_lng: 75.2 });
  expect(response.status).toBe(201);
  createdOrderIds.push(response.body.id);
  return { id: response.body.id, customer, restaurant };
}

function eventBody(orderId, amount = 12.5, eventId = `evt_${randomUUID()}`, type = 'payment.succeeded') {
  return JSON.stringify({ id: eventId, type, data: { order_id: orderId, amount } });
}

function sign(rawBody, timestamp = Math.floor(Date.now() / 1000)) {
  const timestampText = String(timestamp);
  const signature = createHmac('sha256', secret).update(`${timestampText}.${rawBody}`).digest('hex');
  return `t=${timestampText},v1=${signature}`;
}

function sendRaw(rawBody, signature = sign(rawBody), transmittedBody = rawBody) {
  return request(app)
    .post('/api/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('X-Signature', signature)
    .send(transmittedBody);
}

async function sendEvent(orderId, amount = 12.5, eventId) {
  const body = eventBody(orderId, amount, eventId);
  return sendRaw(body);
}

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  if (createdOrderIds.length) await prisma.paymentEvent.deleteMany({ where: { orderId: { in: createdOrderIds } } });
  if (createdOrderIds.length) await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
  if (createdUserIds.length) await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.$disconnect();
});

describe('signed payment webhook', () => {
  it('accepts an exact signed body, records the event and leaves order status PLACED', async () => {
    const order = await createOrder();
    const eventId = `evt_valid_${randomUUID()}`;
    const diagnosticBody = eventBody(order.id, 12.5, eventId);
    expect(() => verifyWebhookSignature(sign(diagnosticBody), Buffer.from(diagnosticBody))).not.toThrow();
    const response = await sendEvent(order.id, 12.5, eventId);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ received: true, duplicate: false, already_paid: false });
    expect(await prisma.order.findUnique({ where: { id: order.id } })).toMatchObject({ status: 'PLACED', paymentStatus: 'SUCCEEDED' });
    expect(await prisma.paymentEvent.count({ where: { providerEventId: eventId } })).toBe(1);
  });

  it('rejects a missing or malformed signature', async () => {
    const raw = eventBody(randomUUID());
    const missing = await request(app).post('/api/payments/webhook').set('Content-Type', 'application/json').send(Buffer.from(raw));
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe('WEBHOOK_SIGNATURE_INVALID');

    const malformed = await sendRaw(raw, 'bad-signature');
    expect(malformed.status).toBe(401);
  });

  it('rejects incorrect and modified-body signatures', async () => {
    const raw = eventBody(randomUUID());
    const invalidSignature = `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`;
    expect((await sendRaw(raw, invalidSignature)).status).toBe(401);

    const validOrder = await createOrder();
    const signedBody = eventBody(validOrder.id, 12.5);
    const changedBody = eventBody(validOrder.id, 12.5, 'evt_changed_body');
    const modified = await sendRaw(signedBody, sign(signedBody), changedBody);
    expect(modified.status).toBe(401);
    expect((await prisma.order.findUnique({ where: { id: validOrder.id } })).paymentStatus).toBe('PENDING');
  });

  it('rejects expired and unreasonable future timestamps', async () => {
    const raw = eventBody(randomUUID());
    const now = Math.floor(Date.now() / 1000);
    const expired = await sendRaw(raw, sign(raw, now - 301));
    const future = await sendRaw(raw, sign(raw, now + 301));
    expect(expired.status).toBe(401);
    expect(future.status).toBe(401);
    expect(expired.body.error.code).toBe('WEBHOOK_TIMESTAMP_INVALID');
  });

  it('rejects signed malformed JSON and unsupported event types', async () => {
    const invalidJson = await sendRaw('{"id":');
    expect(invalidJson.status).toBe(400);
    expect(invalidJson.body.error.code).toBe('INVALID_JSON');

    const invalidEvent = await sendRaw(eventBody(randomUUID(), 12.5, 'evt_wrong_type', 'payment.failed'));
    expect(invalidEvent.status).toBe(400);
    expect(invalidEvent.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects an unknown order and a mismatched amount without recording an event', async () => {
    const unknownEvent = `evt_unknown_${randomUUID()}`;
    expect((await sendEvent(randomUUID(), 12.5, unknownEvent)).status).toBe(404);
    const order = await createOrder();
    const mismatchId = `evt_mismatch_${randomUUID()}`;
    const mismatch = await sendEvent(order.id, 12.51, mismatchId);
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error.code).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect(await prisma.paymentEvent.count({ where: { providerEventId: { in: [unknownEvent, mismatchId] } } })).toBe(0);
  });

  it('acknowledges an identical duplicate event without repeating effects', async () => {
    const order = await createOrder();
    const eventId = `evt_duplicate_${randomUUID()}`;
    const first = await sendEvent(order.id, 12.5, eventId);
    const replay = await sendEvent(order.id, 12.5, eventId);

    expect(first.status).toBe(200);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ received: true, duplicate: true, already_paid: false });
    expect(await prisma.paymentEvent.count({ where: { providerEventId: eventId } })).toBe(1);
  });

  it('rejects a conflicting payload that reuses a provider event ID', async () => {
    const order = await createOrder();
    const eventId = `evt_conflict_${randomUUID()}`;
    expect((await sendEvent(order.id, 12.5, eventId)).status).toBe(200);
    const conflict = await sendEvent(order.id, 11.5, eventId);
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('PAYMENT_EVENT_CONFLICT');
    expect(await prisma.paymentEvent.count({ where: { providerEventId: eventId } })).toBe(1);
  });

  it('handles concurrent duplicate deliveries using the unique event ID', async () => {
    const order = await createOrder();
    const eventId = `evt_race_${randomUUID()}`;
    const raw = eventBody(order.id, 12.5, eventId);
    const [first, second] = await Promise.all([sendRaw(raw), sendRaw(raw)]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect([first.body.duplicate, second.body.duplicate].sort()).toEqual([false, true]);
    expect(await prisma.paymentEvent.count({ where: { providerEventId: eventId } })).toBe(1);
    expect((await prisma.order.findUnique({ where: { id: order.id } })).paymentStatus).toBe('SUCCEEDED');
  });

  it('records a different valid event for an already paid order without updating it again', async () => {
    const order = await createOrder();
    const firstEvent = `evt_paid_first_${randomUUID()}`;
    const secondEvent = `evt_paid_second_${randomUUID()}`;
    await sendEvent(order.id, 12.5, firstEvent);
    const second = await sendEvent(order.id, 12.5, secondEvent);

    expect(second.status).toBe(200);
    expect(second.body).toEqual({ received: true, duplicate: false, already_paid: true });
    expect(await prisma.paymentEvent.count({ where: { orderId: order.id } })).toBe(2);
    expect((await prisma.order.findUnique({ where: { id: order.id } })).status).toBe('PLACED');
  });

  it('allows restaurant acceptance after payment, without auto-accepting', async () => {
    const order = await createOrder();
    const payment = await sendEvent(order.id);
    expect(payment.status).toBe(200);
    expect((await prisma.order.findUnique({ where: { id: order.id } })).status).toBe('PLACED');

    const acceptance = await request(app)
      .post(`/api/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${order.restaurant.token}`)
      .send({ status: 'ACCEPTED' });
    expect(acceptance.status).toBe(200);
    expect(acceptance.body.status).toBe('ACCEPTED');
  });

  it('does not reactivate a cancelled order or persist its payment event', async () => {
    const order = await createOrder();
    await request(app)
      .post(`/api/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${order.customer.token}`)
      .send({ status: 'CANCELLED' });
    const eventId = `evt_cancelled_${randomUUID()}`;
    const response = await sendEvent(order.id, 12.5, eventId);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('ORDER_CANCELLED');
    expect(await prisma.paymentEvent.count({ where: { providerEventId: eventId } })).toBe(0);
    expect((await prisma.order.findUnique({ where: { id: order.id } })).status).toBe('CANCELLED');
  });
});
