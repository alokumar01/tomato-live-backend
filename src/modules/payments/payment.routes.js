import { Router } from 'express';
import { paymentWebhookHandler } from './payment.controller.js';

export function createPaymentRouter(prisma, publishTracking) {
  const router = Router();
  router.post('/webhook', (request, response) => paymentWebhookHandler(prisma, publishTracking, request, response));
  return router;
}
