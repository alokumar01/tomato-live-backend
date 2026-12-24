import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { createToken } from '../auth.js';
import { HttpError } from '../errors.js';
import { initializeRiderLocations } from '../modules/riders/rider.service.js';

const actorsSchema = z.object({
  riders: z.number().int().min(0).max(1000),
  restaurants: z.number().int().min(0).max(1000),
  customers: z.number().int().min(0).max(5000),
  near: z.object({
    lat: z.number().min(-85.05112878).max(85.05112878),
    lng: z.number().min(-180).max(180),
  }).strict(),
  rider_capacity: z.number().int().min(1).max(20),
}).strict();

export function createEvalRouter(prisma, redis, enabled) {
  const router = Router();

  router.post('/actors', async (request, response) => {
    if (!enabled) {
      throw new HttpError(404, 'NOT_FOUND', 'Not found');
    }

    const parsed = actorsSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Request body is invalid', parsed.error.issues.map(({ path, message }) => ({ path, message })));
    }

    const { riders: riderCount, restaurants: restaurantCount, customers: customerCount, near, rider_capacity: capacity } = parsed.data;
    const users = [];
    for (const [role, count] of [['RIDER', riderCount], ['RESTAURANT', restaurantCount], ['CUSTOMER', customerCount]]) {
      for (let index = 0; index < count; index += 1) {
        users.push({ id: randomUUID(), email: `eval-${randomUUID()}@example.invalid`, role });
      }
    }

    const byRole = {
      RIDER: users.filter((user) => user.role === 'RIDER'),
      RESTAURANT: users.filter((user) => user.role === 'RESTAURANT'),
      CUSTOMER: users.filter((user) => user.role === 'CUSTOMER'),
    };

    await prisma.$transaction(async (transaction) => {
      if (users.length) await transaction.user.createMany({ data: users });
      if (byRole.RIDER.length) {
        await transaction.rider.createMany({ data: byRole.RIDER.map((user) => ({ id: user.id, capacity })) });
      }
      if (byRole.RESTAURANT.length) {
        await transaction.restaurant.createMany({
          data: byRole.RESTAURANT.map((user) => ({ id: user.id, latitude: near.lat, longitude: near.lng })),
        });
      }
    });

    await initializeRiderLocations(redis, byRole.RIDER.map((user) => user.id), near.lat, near.lng);

    response.status(201).json({
      riders: byRole.RIDER.map((user) => ({ id: user.id, token: createToken(user), capacity })),
      restaurants: byRole.RESTAURANT.map((user) => ({ id: user.id, token: createToken(user) })),
      customers: byRole.CUSTOMER.map((user) => ({ id: user.id, token: createToken(user) })),
    });
  });

  return router;
}
