// Purpose: Verifies the bearer token, checks it has not been revoked (G3: per-user token version), and builds a branded AuthUser so downstream code never trusts raw JWT claims.
// @ts-check
import jwt from 'jsonwebtoken';
import { OrgId, UserId } from '@supplychainx/shared/ids';
import { toUserRole } from '../modules/rbac/schema.js';
import { getTokenState } from '../modules/auth/tokenVersionService.js';
import { observeTokenCheckUnavailable } from '../observability/sessionMetrics.js';
import { AppError } from '../utils/envelope.js';
import { ServiceUnavailableError } from '../utils/errors.js';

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
 * @returns {{ user: AuthUser, tokenVersion: number }}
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
    const decoded = jwt.verify(token, secret);
    const user = buildAuthUserFromPayload(decoded);
    // Tokens issued before G3 carry no version: they match version 0.
    const tokenVersion = typeof decoded === 'string' ? 0 : Number(decoded['tv'] ?? 0);
    return { user, tokenVersion };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(401, 'UNAUTHORIZED', 'Invalid or expired access token');
  }
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Reject a token issued before the user's current token version, or for an inactive user (G3).
 * If the version cannot be read, writes fail closed (503) and reads proceed on the token's own
 * claims, as before G3; both are counted (ADR-042).
 * @param {string} method
 * @param {AuthUser} user
 * @param {number} tokenVersion
 */
export async function assertTokenCurrent(method, user, tokenVersion) {
  /** @type {Awaited<ReturnType<typeof getTokenState>>} */
  let state;
  try {
    state = await getTokenState({ userId: user.userId, orgId: user.orgId });
  } catch {
    const read = READ_METHODS.has(String(method).toUpperCase());
    observeTokenCheckUnavailable({ outcome: read ? 'allowed_read' : 'refused_write' });
    if (read) return;
    throw new ServiceUnavailableError('Cannot verify the session right now; try again');
  }
  if (!state || !state.isActive || state.tokenVersion !== tokenVersion) {
    throw new AppError(401, 'TOKEN_REVOKED', 'Access token has been revoked; refresh to continue');
  }
}

/**
 * @param {AppConfig} config
 * @returns {(req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => void}
 */
export function authenticate(config) {
  /** @type {(req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => Promise<void>} */
  const middleware = async (req, _res, next) => {
    try {
      const { user, tokenVersion } = verifyAccessHeader(
        req.headers.authorization,
        config.JWT_ACCESS_SECRET
      );
      await assertTokenCurrent(req.method, user, tokenVersion);
      req.user = user;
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
