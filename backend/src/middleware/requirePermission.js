import { AppError } from '../utils/envelope.js';
import { hasPermission } from '../modules/rbac/schema.js';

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
