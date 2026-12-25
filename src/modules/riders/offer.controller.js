import { HttpError } from '../../errors.js';
import { serializeOrder } from '../orders/order.service.js';
import { riderIdSchema } from './rider.schema.js';
import { acceptOffer, listRiderOffers } from '../dispatch/dispatch.service.js';

function validateRiderPath(request, actor) {
  const parsed = riderIdSchema.safeParse(request.params.id);
  if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Rider ID is invalid');
  if (actor.id !== parsed.data) throw new HttpError(403, 'FORBIDDEN', 'Riders can access only their own offers');
  return parsed.data;
}

export async function listRiderOffersHandler(prisma, request, response) {
  const riderId = validateRiderPath(request, request.actor);
  response.json(await listRiderOffers(prisma, riderId));
}

export async function acceptRiderOfferHandler(prisma, redis, publishTracking, request, response) {
  const riderId = validateRiderPath(request, request.actor);
  const offerId = riderIdSchema.safeParse(request.params.offerId);
  if (!offerId.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Offer ID is invalid');
  const result = await acceptOffer(prisma, redis, riderId, offerId.data);
  if (publishTracking && !result.duplicate) {
    await publishTracking({ type: 'rider.assigned', orderId: result.order.id, riderId });
  }
  response.json({ accepted: result.accepted, duplicate: result.duplicate, order: serializeOrder(result.order) });
}
