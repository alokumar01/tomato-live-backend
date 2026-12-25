import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { HttpError } from '../../errors.js';
import { paymentEventSchema } from './payment.schema.js';
import { processPaymentEvent } from './payment.service.js';

const timestampToleranceSeconds = 300;

export function verifyWebhookSignature(signatureHeader, rawBody, nowSeconds = Math.floor(Date.now() / 1000)) {
  const match = /^t=(\d+),v1=([a-fA-F0-9]{64})$/.exec(signatureHeader ?? '');
  if (!match) throw new HttpError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Webhook signature is missing or malformed');

  const timestamp = Number(match[1]);
  if (!Number.isSafeInteger(timestamp)
    || timestamp < nowSeconds - timestampToleranceSeconds
    || timestamp > nowSeconds + timestampToleranceSeconds) {
    throw new HttpError(401, 'WEBHOOK_TIMESTAMP_INVALID', 'Webhook timestamp is outside the 300 second tolerance');
  }

  const expected = createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET)
    .update(`${match[1]}.`)
    .update(rawBody)
    .digest();
  const received = Buffer.from(match[2], 'hex');
  if (!timingSafeEqual(expected, received)) {
    throw new HttpError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Webhook signature is invalid');
  }
  return true;
}

export async function paymentWebhookHandler(prisma, publishTracking, request, response) {
  const rawBody = request.body;
  if (!Buffer.isBuffer(rawBody)) {
    throw new HttpError(400, 'INVALID_WEBHOOK_BODY', 'Webhook body must be JSON');
  }

  verifyWebhookSignature(request.get('x-signature'), rawBody);

  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Webhook body must be valid JSON');
  }

  const parsed = paymentEventSchema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Webhook body is invalid', parsed.error.issues.map(({ path, message }) => ({ path, message })));
  }

  const result = await processPaymentEvent(prisma, parsed.data);
  if (publishTracking && !result.duplicate && !result.alreadyPaid) {
    await publishTracking({ type: 'order.payment', orderId: parsed.data.data.order_id });
  }
  response.status(200).json({ received: true, duplicate: result.duplicate, already_paid: result.alreadyPaid });
}
