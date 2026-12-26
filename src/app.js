import express from 'express';
import { fileURLToPath } from 'node:url';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { handleError, HttpError } from './errors.js';
import { createAuthRouter } from './routes/auth.js';
import { createEvalRouter } from './routes/eval.js';
import { logger } from './logger.js';
import { createOrderRouter } from './modules/orders/order.routes.js';
import { createPaymentRouter } from './modules/payments/payment.routes.js';
import { createRiderRouter } from './modules/riders/rider.routes.js';
import { createTrackingRouter } from './modules/tracking/tracking.routes.js';
import { createSupportRouter } from './modules/support/support.routes.js';

const openApiFile = fileURLToPath(new URL('../docs/openapi.yaml', import.meta.url));

export function createApp(dependencies, options = {}) {
  const app = express();
  app.use('/api/payments/webhook', express.raw({ type: 'application/json', limit: '16kb' }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/', (_request, response) => {
    response.json({
      name: 'Tomato Live',
      description: 'Backend API for order management, delivery dispatch, live tracking, and AI order support.',
      version: '0.1.0',
      documentation_url: '/docs/',
      health_endpoint: '/health',
    });
  });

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

  app.get('/docs/openapi.yaml', (_request, response) => {
    response.type('application/yaml').sendFile(openApiFile);
  });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(null, {
    swaggerOptions: { url: '/docs/openapi.yaml' },
  }));

  app.use('/api/auth', createAuthRouter(dependencies.prisma));
  app.use('/api/eval', createEvalRouter(dependencies.prisma, dependencies.redis, options.enableEvalEndpoints ?? env.ENABLE_EVAL_ENDPOINTS));
  app.use('/api/orders', createOrderRouter(dependencies.prisma, dependencies.dispatchQueue, dependencies.publishTracking));
  app.use('/api/payments', createPaymentRouter(dependencies.prisma, dependencies.publishTracking));
  app.use('/api/riders', createRiderRouter(dependencies.prisma, dependencies.redis, dependencies.publishTracking));
  app.use('/api/orders', createTrackingRouter(dependencies.prisma, dependencies.redis, dependencies.trackingHub));
  app.use('/api/support', createSupportRouter({
    ...dependencies,
    supportThresholds: dependencies.supportThresholds ?? {
      preparation: env.SUPPORT_PREPARATION_DELAY_MINUTES,
      assignment: env.SUPPORT_ASSIGNMENT_DELAY_MINUTES,
      delivery: env.SUPPORT_DELIVERY_DELAY_MINUTES,
    },
  }));
  app.use((_request, _response, next) => next(new HttpError(404, 'NOT_FOUND', 'Not found')));
  app.use((error, request, response, next) => {
    if (!(error?.status >= 400 && error?.status < 500)) {
      logger.error({ err: error, path: request.path }, 'Unhandled request error');
    }
    handleError(error, request, response, next);
  });

  return app;
}
