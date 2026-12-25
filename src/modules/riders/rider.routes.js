import { Router } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { updateRiderLocationHandler } from './rider.controller.js';
import { acceptRiderOfferHandler, listRiderOffersHandler } from './offer.controller.js';

export function createRiderRouter(prisma, redis, publishTracking) {
  const router = Router();
  router.post('/:id/location', requireAuth, requireRole('RIDER'), (request, response) => updateRiderLocationHandler(redis, publishTracking, request, response));
  router.get('/:id/offers', requireAuth, requireRole('RIDER'), (request, response) => listRiderOffersHandler(prisma, request, response));
  router.post('/:id/offers/:offerId/accept', requireAuth, requireRole('RIDER'), (request, response) => acceptRiderOfferHandler(prisma, redis, publishTracking, request, response));
  return router;
}
