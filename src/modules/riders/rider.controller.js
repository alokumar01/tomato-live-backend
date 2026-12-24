import { HttpError } from '../../errors.js';
import { riderIdSchema, riderLocationSchema } from './rider.schema.js';
import { updateRiderLocation } from './rider.service.js';

export async function updateRiderLocationHandler(redis, request, response) {
  const riderId = riderIdSchema.safeParse(request.params.id);
  if (!riderId.success) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Rider ID is invalid', riderId.error.issues.map(({ path, message }) => ({ path, message })));
  }
  if (request.actor.id !== riderId.data) {
    throw new HttpError(403, 'FORBIDDEN', 'Riders can update only their own location');
  }

  const location = riderLocationSchema.safeParse(request.body);
  if (!location.success) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Location is invalid', location.error.issues.map(({ path, message }) => ({ path, message })));
  }
  response.json(await updateRiderLocation(redis, riderId.data, location.data.lat, location.data.lng));
}
