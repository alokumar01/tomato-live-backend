import { Router } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { askSupportHandler } from './support.controller.js';

export function createSupportRouter(dependencies) {
  const router = Router();
  router.post('/ask', requireAuth, requireRole('CUSTOMER', 'ADMIN'), (request, response) => askSupportHandler(dependencies, request, response));
  return router;
}
