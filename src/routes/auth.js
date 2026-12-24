import { Router } from 'express';
import { z } from 'zod';
import { authenticateLogin } from '../auth.js';
import { HttpError } from '../errors.js';

const loginSchema = z.object({
  email: z.string().email().max(320),
  password: z.string().min(1).max(200),
}).strict();

export function createAuthRouter(prisma) {
  const router = Router();

  router.post('/login', async (request, response) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Request body is invalid', parsed.error.issues.map(({ path, message }) => ({ path, message })));
    }
    response.json(await authenticateLogin(prisma, parsed.data.email, parsed.data.password));
  });

  return router;
}
