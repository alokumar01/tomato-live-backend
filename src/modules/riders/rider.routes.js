import { Router } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { updateRiderLocationHandler } from './rider.controller.js';

export function createRiderRouter(redis) {
  const router = Router();
  router.post('/:id/location', requireAuth, requireRole('RIDER'), (request, response) => updateRiderLocationHandler(redis, request, response));
  return router;
}
