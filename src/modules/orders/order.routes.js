import { Router } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { createOrderHandler, getOrderHandler, updateOrderStatusHandler } from './order.controller.js';

export function createOrderRouter(prisma, queue, publishTracking) {
  const router = Router();

  router.post('/', requireAuth, requireRole('CUSTOMER'), (request, response) => createOrderHandler(prisma, request, response));
  router.get('/:id', requireAuth, (request, response) => getOrderHandler(prisma, request, response));
  router.post('/:id/status', requireAuth, (request, response) => updateOrderStatusHandler(prisma, queue, publishTracking, request, response));

  return router;
}
