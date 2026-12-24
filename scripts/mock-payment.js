import { createHmac, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { env } from '../src/config/env.js';

const inputSchema = z.tuple([
  z.string().uuid(),
  z.string().regex(/^\d+(\.\d{1,2})?$/),
]);
const parsed = inputSchema.safeParse(process.argv.slice(2));
if (!parsed.success) {
  console.error('Usage: pnpm run payment:mock -- <order-uuid> <amount>');
  process.exitCode = 1;
} else {
  const [orderId, amountText] = parsed.data;
  const event = {
    id: `evt_${randomUUID()}`,
    type: 'payment.succeeded',
    data: { order_id: orderId, amount: Number(amountText) },
  };
  const rawBody = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  const webhookUrl = `${env.API_BASE_URL.replace(/\/+$/, '')}/api/payments/webhook`;

  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Signature': `t=${timestamp},v1=${signature}`,
    },
    body: rawBody,
  });
  console.log(`HTTP ${response.status}`);
  console.log(await response.text());
}
