// @ts-check
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { asyncHandler } from '../../utils/asyncHandler.js';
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
    handler: (_req, res) => {
      return res.status(429).json({
        success: false,
        data: null,
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many login attempts, please try again later',
          details: null,
        },
        meta: { requestId: res.locals.requestId || null },
      });
    },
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
