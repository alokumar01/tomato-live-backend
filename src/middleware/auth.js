import { HttpError } from '../errors.js';
import { verifyToken } from '../auth.js';

export function requireAuth(request, _response, next) {
  const authorization = request.get('authorization');
  if (!authorization?.startsWith('Bearer ')) {
    return next(new HttpError(401, 'AUTHENTICATION_REQUIRED', 'A Bearer token is required'));
  }

  request.actor = verifyToken(authorization.slice('Bearer '.length));
  return next();
}

export function requireRole(...allowedRoles) {
  return (request, _response, next) => {
    if (!request.actor) {
      return next(new HttpError(401, 'AUTHENTICATION_REQUIRED', 'A Bearer token is required'));
    }
    if (!allowedRoles.includes(request.actor.role)) {
      return next(new HttpError(403, 'FORBIDDEN', 'This account cannot access this resource'));
    }
    return next();
  };
}

export function assertOwnsResource(actor, ownerUserId) {
  if (actor.id !== ownerUserId) {
    throw new HttpError(403, 'FORBIDDEN', 'This account does not own this resource');
  }
}
