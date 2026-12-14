// Purpose: RBAC gate: rejects requests whose role lacks the resource/action pair before any handler runs.
// @ts-check
import { AppError } from '../utils/envelope.js';
import { hasPermission } from '../modules/rbac/schema.js';

/** @typedef {import('../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../types/common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('../types/common.js').ExpressNextFunction} ExpressNextFunction */

/**
 * @param {string} resource
 * @param {string} action
 * @returns {(req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => void}
 */
export function requirePermission(resource, action) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
    }
    if (!hasPermission(req.user.role, resource, action)) {
      return next(
        new AppError(403, 'FORBIDDEN', `Role ${req.user.role} cannot ${action} ${resource}`)
      );
    }
    return next();
  };
}
