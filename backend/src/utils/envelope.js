// Purpose: One success/error response envelope and actor extraction so every endpoint answers in the same shape.
// @ts-check
import { AppError } from './errors.js';

export {
  AppError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  ServiceUnavailableError,
} from './errors.js';

/** @typedef {import('../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../types/common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('../types/common.js').OrgId} OrgId */
/** @typedef {import('../types/common.js').UserId} UserId */
/** @typedef {import('../types/common.js').UserRole} UserRole */

/**
 * The success envelope for a response, without sending it: used by sendSuccess, and by the
 * Idempotency-Key completion that stores the exact body inside the business transaction (J1).
 * @param {ExpressResponse} res
 * @param {unknown} [data]
 * @param {Record<string, unknown>} [meta]
 */
export function successBody(res, data = null, meta = {}) {
  const requestId = res.locals.requestId || res.getHeader('X-Request-Id') || null;
  return { success: true, data, error: null, meta: { requestId, ...meta } };
}

/**
 * @param {ExpressResponse} res
 * @param {unknown} [data]
 * @param {Record<string, unknown>} [meta]
 * @param {number} [statusCode]
 */
export function sendSuccess(res, data = null, meta = {}, statusCode = 200) {
  return res.status(statusCode).json(successBody(res, data, meta));
}

/**
 * Extract string requestId safely from Express Request (compatible with pino-http ReqId).
 * @param {{ id?: unknown } | null | undefined} req
 * @returns {string | null}
 */
export function getRequestId(req) {
  return typeof req?.id === 'string' ? req.id : null;
}

/**
 * Extract typed actor context from an authenticated request.
 * @param {AuthenticatedRequest} req
 * @returns {{ orgId: OrgId, actorUserId: UserId, actorRole: UserRole, requestId: string | null }}
 */
export function getActorContext(req) {
  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication context missing');
  }
  return {
    orgId: req.user.orgId,
    actorUserId: req.user.userId,
    actorRole: req.user.role,
    requestId: getRequestId(req),
  };
}

/**
 * @param {ExpressResponse} res
 * @param {{ code?: string | undefined, message?: string | undefined, details?: unknown }} error
 * @param {Record<string, unknown>} [meta]
 * @param {number} [statusCode]
 */
export function sendError(res, error, meta = {}, statusCode = 500) {
  const requestId = res.locals.requestId || res.getHeader('X-Request-Id') || null;
  return res.status(statusCode).json({
    success: false,
    data: null,
    error: {
      code: error.code || 'INTERNAL_ERROR',
      message: error.message || 'Internal server error',
      details: error.details ?? null,
    },
    meta: {
      requestId,
      ...meta,
    },
  });
}
