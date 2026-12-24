import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from './config/env.js';
import { HttpError } from './errors.js';

const roles = new Set(['CUSTOMER', 'RESTAURANT', 'RIDER', 'ADMIN']);

export function createToken(user) {
  return jwt.sign({ role: user.role }, env.JWT_SECRET, {
    algorithm: 'HS256',
    subject: user.id,
    expiresIn: env.JWT_EXPIRES_IN,
  });
}

export function verifyToken(token) {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof payload !== 'object' || typeof payload.sub !== 'string' || !roles.has(payload.role)) {
      throw new Error('Invalid token claims');
    }
    return { id: payload.sub, role: payload.role };
  } catch {
    throw new HttpError(401, 'INVALID_TOKEN', 'Bearer token is invalid or expired');
  }
}

export async function authenticateLogin(prisma, email, password) {
  const user = await prisma.user.findUnique({ where: { email } });
  const validPassword = user?.passwordHash
    ? await bcrypt.compare(password, user.passwordHash)
    : false;
  if (!user || !validPassword) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  }

  return { token: createToken(user), actor: { id: user.id, role: user.role } };
}

export function hashPassword(password) {
  return bcrypt.hash(password, 12);
}
