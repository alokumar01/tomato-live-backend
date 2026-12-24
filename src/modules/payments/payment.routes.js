import { Router } from 'express';
import { paymentWebhookHandler } from './payment.controller.js';

export function createPaymentRouter(prisma) {
  const router = Router();
  router.post('/webhook', (request, response) => paymentWebhookHandler(prisma, request, response));
  return router;
}
