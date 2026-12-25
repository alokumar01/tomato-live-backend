import { HttpError } from '../../errors.js';
import { orderIdSchema } from '../orders/order.schema.js';
import { getTrackingSnapshot } from './tracking.service.js';

export async function trackOrderHandler(prisma, redis, trackingHub, request, response) {
  const parsedId = orderIdSchema.safeParse(request.params.id);
  if (!parsedId.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Order ID is invalid');

  // Authorize before committing to a streaming response, so 401/403/404 remain normal JSON errors.
  await getTrackingSnapshot(prisma, redis, parsedId.data, request.actor);
  if (!trackingHub) throw new HttpError(503, 'TRACKING_UNAVAILABLE', 'Live tracking is temporarily unavailable');

  response.status(200);
  response.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  response.flushHeaders();
  trackingHub.subscribe(response, parsedId.data, request.actor);
}
