import { z } from 'zod';

const totalSchema = z.number()
  .positive()
  .max(99_999_999.99)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001, 'Total may have at most two decimal places');

export const createOrderSchema = z.object({
  restaurant_id: z.string().uuid(),
  total: totalSchema,
  delivery_lat: z.number().min(-90).max(90),
  delivery_lng: z.number().min(-180).max(180),
}).strict();

export const orderIdSchema = z.string().uuid();

export const updateOrderStatusSchema = z.object({
  status: z.enum(['ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED']),
}).strict();

export function getIdempotencyKey(request) {
  const value = request.get('idempotency-key')?.trim();
  if (!value || value.length > 200) return null;
  return value;
}

export function normalizeOrderInput(input) {
  return {
    restaurantId: input.restaurant_id,
    total: (Math.round(input.total * 100) / 100).toFixed(2),
    deliveryLatitude: Object.is(input.delivery_lat, -0) ? 0 : input.delivery_lat,
    deliveryLongitude: Object.is(input.delivery_lng, -0) ? 0 : input.delivery_lng,
  };
}
