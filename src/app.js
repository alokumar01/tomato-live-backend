import express from 'express';
import { logger } from './logger.js';

/** @typedef {{ prisma: { $queryRaw: (query: TemplateStringsArray) => Promise<unknown> }, redis: { ping: () => Promise<string> } }} HealthDependencies */

/** @param {HealthDependencies} dependencies */
export function createApp(dependencies) {
  const app = express();
  app.use(express.json());

  app.get('/health', async (_request, response) => {
    const checks = await Promise.allSettled([
      dependencies.prisma.$queryRaw`SELECT 1`,
      dependencies.redis.ping(),
    ]);
    const healthy = checks.every((check) => check.status === 'fulfilled');
    response.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'unavailable',
      checks: {
        postgres: checks[0].status === 'fulfilled' ? 'ok' : 'error',
        redis: checks[1].status === 'fulfilled' ? 'ok' : 'error',
      },
    });
  });

  app.use((/** @type {Error} */ error, /** @type {import('express').Request} */ _request, /** @type {import('express').Response} */ response, /** @type {import('express').NextFunction} */ _next) => {
    logger.error({ err: error }, 'Unhandled request error');
    response.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' } });
  });

  return app;
}
