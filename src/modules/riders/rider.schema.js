import { z } from 'zod';

export const redisLatitudeLimit = 85.05112878;

export const riderIdSchema = z.string().uuid();

export const riderLocationSchema = z.object({
  lat: z.number().finite().min(-redisLatitudeLimit).max(redisLatitudeLimit),
  lng: z.number().finite().min(-180).max(180),
}).strict();
