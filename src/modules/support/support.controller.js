import { HttpError } from '../../errors.js';
import { supportQuestionSchema } from './support.schema.js';
import { askOrderSupport } from './support.service.js';

export async function askSupportHandler(dependencies, request, response) {
  const parsed = supportQuestionSchema.safeParse(request.body);
  if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Order ID and question are invalid');
  const result = await askOrderSupport({
    prisma: dependencies.prisma,
    redis: dependencies.redis,
    provider: dependencies.supportProvider,
    orderId: parsed.data.order_id,
    question: parsed.data.question,
    actor: request.actor,
    thresholds: dependencies.supportThresholds,
  });
  response.json(result);
}
