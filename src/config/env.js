import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN: z.string().regex(/^\d+[smhd]$/).default('1h'),
  ENABLE_EVAL_ENDPOINTS: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  PAYMENT_WEBHOOK_SECRET: z.string().min(16),
  API_BASE_URL: z.string().url().default('http://localhost:3000'),
  RIDER_SEARCH_RADIUS_KM: z.coerce.number().positive().max(100).default(5),
  DISPATCH_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  DISPATCH_RECONCILE_INTERVAL_MS: z.coerce.number().int().min(1_000).max(300_000).default(5_000),
  ETA_AVERAGE_SPEED_KMH: z.coerce.number().positive().max(150).default(25),
  ETA_ROAD_DISTANCE_MULTIPLIER: z.coerce.number().min(1).max(3).default(1.3),
  TRACKING_REFRESH_INTERVAL_MS: z.coerce.number().int().min(1_000).max(300_000).default(15_000),
  GEMINI_API_KEY: z.preprocess((value) => value === '' ? undefined : value, z.string().trim().min(1).optional()),
  GEMINI_MODEL: z.string().trim().min(1).default('gemini-3.5-flash-lite'),
  GEMINI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(15_000),
  SUPPORT_PREPARATION_DELAY_MINUTES: z.coerce.number().int().min(1).max(240).default(20),
  SUPPORT_ASSIGNMENT_DELAY_MINUTES: z.coerce.number().int().min(1).max(240).default(10),
  SUPPORT_DELIVERY_DELAY_MINUTES: z.coerce.number().int().min(1).max(240).default(45),
});

const result = envSchema.safeParse(process.env);
if (!result.success) {
  console.error('Invalid environment configuration:', result.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = result.data;
