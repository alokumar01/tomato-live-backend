import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { trackOrderHandler } from './tracking.controller.js';

export function createTrackingRouter(prisma, redis, trackingHub) {
  const router = Router();
  router.get('/:id/track', requireAuth, (request, response) => trackOrderHandler(prisma, redis, trackingHub, request, response));
  return router;
}
