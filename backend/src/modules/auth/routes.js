// Purpose: Express routes for auth: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { RateLimitError } from '../../utils/envelope.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import { acceptInviteSchema, loginSchema, registerSchema } from './schema.js';
import { createAuthController } from './controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/**
 * @param {AppConfig} config
 * @param {{ authRateLimitMax?: number }} [deps]
 */
export function createAuthRouter(config, { authRateLimitMax = 10 } = {}) {
  const router = Router();
  const controller = createAuthController(config);

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: authRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new RateLimitError('Too many login attempts, please try again later')),
  });

  router.post('/register', validate({ body: registerSchema }), asyncHandler(controller.register));
  router.post(
    '/login',
    loginLimiter,
    validate({ body: loginSchema }),
    asyncHandler(controller.login)
  );
  router.post('/refresh', asyncHandler(controller.refresh));
  router.post('/logout', asyncHandler(controller.logout));
  router.post(
    '/accept-invite',
    validate({ body: acceptInviteSchema }),
    asyncHandler(controller.acceptInvite)
  );
  router.get('/me', authenticate(config), asyncHandler(controller.me));

  return router;
}
