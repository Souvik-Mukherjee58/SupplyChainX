// Purpose: Verifies the bearer token and builds a branded AuthUser so downstream code never trusts raw JWT claims.
// @ts-check
import jwt from 'jsonwebtoken';
import { OrgId, UserId } from '@supplychainx/shared/ids';
import { toUserRole } from '../modules/rbac/schema.js';
import { AppError } from '../utils/envelope.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../types/common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('../types/common.js').ExpressNextFunction} ExpressNextFunction */

/** @typedef {import('../types/common.js').AuthUser} AuthUser */

/**
 * @param {string | jwt.JwtPayload} decoded
 * @returns {AuthUser}
 */
function buildAuthUserFromPayload(decoded) {
  if (!decoded || typeof decoded === 'string') {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid access token payload');
  }
  const role = toUserRole(String(decoded['role'] ?? ''));
  if (!role) {
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid access token role');
  }
  return {
    userId: UserId(decoded.sub),
    orgId: OrgId(decoded['orgId']),
    role,
    email: String(decoded['email'] ?? ''),
  };
}

/**
 * @param {string | undefined} header
 * @param {string} secret
 * @returns {AuthUser}
 */
function verifyAccessHeader(header, secret) {
  if (!header || !header.startsWith('Bearer ')) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing or invalid authorization header');
  }
  const token = header.slice(7).trim();
  if (!token) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing access token');
  }
  try {
    return buildAuthUserFromPayload(jwt.verify(token, secret));
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired access token');
  }
}

/**
 * @param {AppConfig} config
 * @returns {(req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => void}
 */
export function authenticate(config) {
  /** @type {(req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => void} */
  const middleware = (req, _res, next) => {
    try {
      req.user = verifyAccessHeader(req.headers.authorization, config.JWT_ACCESS_SECRET);
      const userRateLimiter = req.app?.locals?.userRateLimiter;
      if (typeof userRateLimiter === 'function') {
        return userRateLimiter(req, _res, next);
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
  // Route metadata only (read by backend/scripts/generateOpenApi.js); request handling ignores it.
  return Object.assign(middleware, { routeDoc: { requiresAuth: true } });
}
