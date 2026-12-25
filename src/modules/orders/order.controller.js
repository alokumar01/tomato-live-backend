import { HttpError } from '../../errors.js';
import { createOrderSchema, getIdempotencyKey, orderIdSchema, updateOrderStatusSchema } from './order.schema.js';
import { createOrder, getOrder, serializeOrder, updateOrderStatus } from './order.service.js';

function validationError(issues) {
  return new HttpError(400, 'VALIDATION_ERROR', 'Request is invalid', issues.map(({ path, message }) => ({ path, message })));
}

export async function createOrderHandler(prisma, request, response) {
  const idempotencyKey = getIdempotencyKey(request);
  if (!idempotencyKey) throw new HttpError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'A valid Idempotency-Key header is required');

  const parsed = createOrderSchema.safeParse(request.body);
  if (!parsed.success) throw validationError(parsed.error.issues);

  const result = await createOrder(prisma, request.actor.id, idempotencyKey, parsed.data);
  response.status(result.replay ? 200 : 201).json(serializeOrder(result.order));
}

export async function getOrderHandler(prisma, request, response) {
  const parsedId = orderIdSchema.safeParse(request.params.id);
  if (!parsedId.success) throw validationError(parsedId.error.issues);
  response.json(await getOrder(prisma, parsedId.data, request.actor));
}

export async function updateOrderStatusHandler(prisma, queue, publishTracking, request, response) {
  const parsedId = orderIdSchema.safeParse(request.params.id);
  if (!parsedId.success) throw validationError(parsedId.error.issues);
  const parsedBody = updateOrderStatusSchema.safeParse(request.body);
  if (!parsedBody.success) throw validationError(parsedBody.error.issues);
  response.json(await updateOrderStatus(prisma, parsedId.data, parsedBody.data.status, request.actor, queue, publishTracking));
}
