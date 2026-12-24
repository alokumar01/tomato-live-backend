import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

describe('GET /health', () => {
  it('reports healthy PostgreSQL and Redis dependencies', async () => {
    const app = createApp({
      prisma: { $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]) },
      redis: { ping: vi.fn().mockResolvedValue('PONG') },
    });

    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', checks: { postgres: 'ok', redis: 'ok' } });
  });
});
