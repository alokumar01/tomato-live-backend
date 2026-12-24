import { z } from 'zod';

export const paymentEventSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.literal('payment.succeeded'),
  data: z.object({
    order_id: z.string().uuid(),
    amount: z.number()
      .positive()
      .max(99_999_999.99)
      .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001, 'Amount may have at most two decimal places'),
  }).strict(),
}).strict();
