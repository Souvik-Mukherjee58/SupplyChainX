// Purpose: Express routes for auth: authenticate, check permission, validate, then delegate to the controller.
// @ts-check
import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { createIpRateLimit } from '../../middleware/redisRateLimit.js';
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
 * @param {(prefix: string, points: number, windowSeconds: number, message: string) => ReturnType<typeof createIpRateLimit>} limit
 * @param {number} authRateLimitMax
 */
function registerPasswordReset(router, reset, limit, authRateLimitMax) {
  const resetLimiter = limit(
    'auth_reset',
    authRateLimitMax,
    15 * 60,
    'Too many password reset attempts, please try again later'
  );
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
 * Per-IP limits for the auth endpoints, kept in Redis when it is ready so they hold across API
 * instances (review R15). Sign-up is limited over an hour and can be set apart from login
 * (AUTH_REGISTER_RATE_LIMIT_MAX) for offices behind one address (A14).
 * @param {{ redisClient: import('../../types/common.js').RedisClientLike | null, authRateLimitMax: number, registerRateLimitMax: number }} params
 */
function authLimiters({ redisClient, authRateLimitMax, registerRateLimitMax }) {
  /** @type {(prefix: string, points: number, windowSeconds: number, message: string) => ReturnType<typeof createIpRateLimit>} */
  const limit = (prefix, points, windowSeconds, message) =>
    createIpRateLimit({ redisClient, prefix, points, windowSeconds, message });
  return {
    limit,
    loginLimiter: limit(
      'auth_login',
      authRateLimitMax,
      15 * 60,
      'Too many login attempts, please try again later'
    ),
    registerLimiter: limit(
      'auth_register',
      registerRateLimitMax,
      60 * 60,
      'Too many sign-ups from this address, please try again later'
    ),
  };
}

/**
 * @param {AppConfig} config
 * @param {{
 *   authRateLimitMax?: number,
 *   registerRateLimitMax?: number,
 *   redisClient?: import('../../types/common.js').RedisClientLike | null,
 *   passwordResetDelivery?: import('./passwordResetDelivery.js').PasswordResetDelivery | undefined,
 *   logger?: import('../../types/common.js').LoggerLike | null,
 *   userSocketEvents?: import('./passwordResetService.js').UserSocketEventsPort | null
 * }} [deps]
 */
export function createAuthRouter(
  config,
  {
    authRateLimitMax = 10,
    registerRateLimitMax = authRateLimitMax,
    redisClient = null,
    passwordResetDelivery,
    logger = null,
    userSocketEvents = null,
  } = {}
) {
  const router = Router();
  const controller = createAuthController(config, { userSocketEvents });
  const reset = createPasswordResetController(config, {
    passwordResetDelivery,
    logger,
    userSocketEvents,
  });

  const { limit, loginLimiter, registerLimiter } = authLimiters({
    redisClient,
    authRateLimitMax,
    registerRateLimitMax,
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
  registerPasswordReset(router, reset, limit, authRateLimitMax);

  return router;
}
