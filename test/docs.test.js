import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

const app = createApp({ prisma: {}, redis: {} });

describe('API documentation', () => {
  it('serves Swagger UI at /docs', async () => {
    const redirect = await request(app).get('/docs');
    expect(redirect.status).toBe(301);
    expect(redirect.headers.location).toBe('/docs/');

    const response = await request(app).get('/docs/');
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/text\/html/);
    expect(response.text).toContain('swagger-ui');
  });

  it('serves the OpenAPI YAML used by Swagger UI', async () => {
    const response = await request(app).get('/docs/openapi.yaml');
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/yaml/);
    expect(response.text).toContain('openapi: 3.0.3');
    expect(response.text).toContain('/api/support/ask:');
  });
});
