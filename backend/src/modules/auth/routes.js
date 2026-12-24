// Purpose: Express routes for auth: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { RateLimitError } from '../../utils/envelope.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/authenticate.js';
import {
  acceptInviteSchema,
  confirmPasswordResetSchema,
  loginSchema,
  registerSchema,
  requestPasswordResetSchema,
} from './schema.js';
import { createAuthController } from './controller.js';
import { createPasswordResetController } from './passwordReset.controller.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */

/**
 * F16: password reset routes, with the same per-IP limit as login so they cannot be used to probe
 * or flood.
 * @param {import('express').Router} router
 * @param {ReturnType<typeof createPasswordResetController>} reset
 * @param {number} authRateLimitMax
 */
function registerPasswordReset(router, reset, authRateLimitMax) {
  const resetLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: authRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new RateLimitError('Too many password reset attempts, please try again later')),
  });
  router.post(
    '/password-reset/request',
    resetLimiter,
    validate({ body: requestPasswordResetSchema }),
    asyncHandler(reset.request)
  );
  router.post(
    '/password-reset/confirm',
    resetLimiter,
    validate({ body: confirmPasswordResetSchema }),
    asyncHandler(reset.confirm)
  );
}

/**
 * @param {AppConfig} config
 * @param {{
 *   authRateLimitMax?: number,
 *   passwordResetDelivery?: import('./passwordResetDelivery.js').PasswordResetDelivery | undefined,
 *   logger?: import('../../types/common.js').LoggerLike | null,
 *   userSocketEvents?: import('./passwordResetService.js').UserSocketEventsPort | null
 * }} [deps]
 */
export function createAuthRouter(
  config,
  { authRateLimitMax = 10, passwordResetDelivery, logger = null, userSocketEvents = null } = {}
) {
  const router = Router();
  const controller = createAuthController(config, { userSocketEvents });
  const reset = createPasswordResetController(config, {
    passwordResetDelivery,
    logger,
    userSocketEvents,
  });

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: authRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new RateLimitError('Too many login attempts, please try again later')),
  });

  // A14: sign-up creates an org and a user, so it is limited per IP like login (over an hour).
  const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: authRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new RateLimitError('Too many sign-ups from this address, please try again later')),
  });

  router.post(
    '/register',
    registerLimiter,
    validate({ body: registerSchema }),
    asyncHandler(controller.register)
  );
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
  router.post('/logout-all', authenticate(config), asyncHandler(controller.logoutAll));
  registerPasswordReset(router, reset, authRateLimitMax);

  return router;
}
