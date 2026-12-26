import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

describe('GET /', () => {
  it('returns public project information without authentication', async () => {
    const app = createApp({ prisma: {}, redis: {} });

    const response = await request(app).get('/');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      name: 'Tomato Live',
      description: 'Backend API for order management, delivery dispatch, live tracking, and AI order support.',
      version: '0.1.0',
      documentation_url: '/docs/',
      health_endpoint: '/health',
    });
  });
});
