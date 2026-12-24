import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { prisma } from '../src/db.js';
import { createToken, hashPassword, verifyToken } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { handleError } from '../src/errors.js';
import { assertOwnsResource, requireAuth, requireRole } from '../src/middleware/auth.js';

const createdUsers = [];
const redis = {
  ping: async () => 'PONG',
  multi() {
    const commands = [];
    const transaction = {
      geoadd: (...args) => { commands.push(['geoadd', args]); return transaction; },
      set: (...args) => { commands.push(['set', args]); return transaction; },
      exec: async () => commands.map(() => [null, 'OK']),
    };
    return transaction;
  },
};
const database = prisma;

function makeApp(enableEvalEndpoints = false) {
  return createApp({ prisma: database, redis }, { enableEvalEndpoints });
}

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  if (createdUsers.length) {
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
  }
  await prisma.$disconnect();
});

describe('authentication and evaluation actors', () => {
  it('logs in an account and returns its role and actor ID', async () => {
    const user = await prisma.user.create({
      data: {
        email: `p12-login-${randomUUID()}@example.invalid`,
        role: 'CUSTOMER',
        passwordHash: await hashPassword('correct-demo-password'),
      },
    });
    createdUsers.push(user.id);

    const response = await request(makeApp()).post('/api/auth/login').send({
      email: user.email,
      password: 'correct-demo-password',
    });

    expect(response.status).toBe(200);
    expect(response.body.actor).toEqual({ id: user.id, role: 'CUSTOMER' });
    expect(verifyToken(response.body.token)).toEqual({ id: user.id, role: 'CUSTOMER' });
  });

  it('rejects invalid login credentials', async () => {
    const response = await request(makeApp()).post('/api/auth/login').send({
      email: 'nobody@example.invalid',
      password: 'incorrect',
    });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects missing and invalid bearer tokens and enforces roles', async () => {
    const protectedApp = express();
    protectedApp.get('/admin', requireAuth, requireRole('ADMIN'), (_request, response) => response.sendStatus(204));
    protectedApp.use((error, request_, response, next) => handleError(error, request_, response, next));

    expect((await request(protectedApp).get('/admin')).status).toBe(401);
    expect((await request(protectedApp).get('/admin').set('Authorization', 'Bearer invalid')).status).toBe(401);
    const customerToken = createToken({ id: 'customer-test-id', role: 'CUSTOMER' });
    expect((await request(protectedApp).get('/admin').set('Authorization', `Bearer ${customerToken}`)).status).toBe(403);
  });

  it('allows only the owning actor ID through the reusable ownership check', () => {
    expect(() => assertOwnsResource({ id: 'actor-1', role: 'CUSTOMER' }, 'actor-1')).not.toThrow();
    expect(() => assertOwnsResource({ id: 'actor-1', role: 'CUSTOMER' }, 'actor-2')).toThrow('does not own');
  });

  it('hides the evaluation endpoint when disabled', async () => {
    const response = await request(makeApp(false)).post('/api/eval/actors').send({});
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('rejects invalid evaluation actor input', async () => {
    const response = await request(makeApp(true)).post('/api/eval/actors').send({
      riders: -1,
      restaurants: 1,
      customers: 1,
      near: { lat: 100, lng: 0 },
      rider_capacity: 2,
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates actors with the exact evaluator response, roles, IDs and capacity', async () => {
    const response = await request(makeApp(true)).post('/api/eval/actors').send({
      riders: 2,
      restaurants: 1,
      customers: 2,
      near: { lat: 31.25, lng: 75.7 },
      rider_capacity: 2,
    });

    expect(response.status).toBe(201);
    expect(Object.keys(response.body).sort()).toEqual(['customers', 'restaurants', 'riders']);
    expect(response.body.riders).toHaveLength(2);
    expect(response.body.restaurants).toHaveLength(1);
    expect(response.body.customers).toHaveLength(2);

    for (const rider of response.body.riders) {
      expect(Object.keys(rider).sort()).toEqual(['capacity', 'id', 'token']);
      expect(rider.capacity).toBe(2);
      expect(verifyToken(rider.token)).toEqual({ id: rider.id, role: 'RIDER' });
      const persisted = await prisma.rider.findUnique({ where: { id: rider.id } });
      expect(persisted).toMatchObject({ id: rider.id, capacity: 2, activeAssignments: 0 });
      createdUsers.push(rider.id);
    }
    for (const restaurant of response.body.restaurants) {
      expect(Object.keys(restaurant).sort()).toEqual(['id', 'token']);
      expect(verifyToken(restaurant.token)).toEqual({ id: restaurant.id, role: 'RESTAURANT' });
      expect(await prisma.restaurant.findUnique({ where: { id: restaurant.id } })).toMatchObject({
        latitude: 31.25,
        longitude: 75.7,
      });
      createdUsers.push(restaurant.id);
    }
    for (const customer of response.body.customers) {
      expect(Object.keys(customer).sort()).toEqual(['id', 'token']);
      expect(verifyToken(customer.token)).toEqual({ id: customer.id, role: 'CUSTOMER' });
      createdUsers.push(customer.id);
    }
  });
});
