import { z } from 'zod';

export const supportQuestionSchema = z.object({
  order_id: z.string().uuid(),
  question: z.string().trim().min(3).max(500),
}).strict();

export const emptyToolArgumentsSchema = z.object({}).strict();
