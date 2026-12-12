import jwt from 'jsonwebtoken';
import { AppError } from '../utils/envelope.js';

export function authenticate(config) {
  return (req, _res, next) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Missing or invalid authorization header'));
    }

    const token = header.slice(7).trim();
    if (!token) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Missing access token'));
    }

    try {
      const payload = jwt.verify(token, config.JWT_ACCESS_SECRET);
      req.user = {
        userId: payload.sub,
        orgId: payload.orgId,
        role: payload.role,
        email: payload.email,
      };
      const userRateLimiter = req.app?.locals?.userRateLimiter;
      if (typeof userRateLimiter === 'function') {
        return userRateLimiter(req, _res, next);
      }
      return next();
    } catch {
      return next(new AppError(401, 'UNAUTHORIZED', 'Invalid or expired access token'));
    }
  };
}
