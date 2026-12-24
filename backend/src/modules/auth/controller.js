// Purpose: HTTP adapter for auth: reads validated input and the actor, calls the service, and shapes the envelope so services stay free of Express.
// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getRequestId, sendSuccess } from '../../utils/envelope.js';
import { acceptInviteSchema, loginSchema, registerSchema } from './schema.js';
import { createAuthService } from './service.js';
import { logoutEverywhere } from './sessionService.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

const REFRESH_COOKIE_NAME = 'refreshToken';

/**
 * Cookie attributes shared by set and clear. SameSite=None is only accepted by browsers with Secure.
 * @param {AppConfig} config
 */
function refreshCookieBase(config) {
  return {
    httpOnly: true,
    sameSite: config.COOKIE_SAMESITE,
    secure: config.NODE_ENV === 'production' || config.COOKIE_SAMESITE === 'none',
    path: '/api/v1/auth',
  };
}

/**
 * @param {ExpressResponse} res
 * @param {string} token
 * @param {Date} expiresAt
 * @param {AppConfig} config
 */
function setRefreshCookie(res, token, expiresAt, config) {
  res.cookie(REFRESH_COOKIE_NAME, token, { ...refreshCookieBase(config), expires: expiresAt });
}

/**
 * @param {ExpressResponse} res
 * @param {AppConfig} config
 */
function clearRefreshCookie(res, config) {
  res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieBase(config));
}

/** @typedef {ReturnType<typeof createAuthService>} AuthService */

/**
 * Register and accept-invite both start a session: set the refresh cookie, return 201 with the session.
 * @param {ExpressResponse} res
 * @param {Awaited<ReturnType<AuthService['register' | 'acceptInvite']>>} result
 * @param {AppConfig} config
 */
function sendNewSession(res, result, config) {
  setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt, config);
  const { accessToken, user, organization, permissions } = result;
  return sendSuccess(res, { accessToken, user, organization, permissions }, {}, 201);
}

/**
 * @param {AuthService} authService
 * @param {AppConfig} config
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleAuthRegister(authService, config, req, res) {
  const body = getValidated(req, 'body', registerSchema);
  const result = await authService.register({ ...body, requestId: getRequestId(req) });
  return sendNewSession(res, result, config);
}

/**
 * @param {AuthService} authService
 * @param {AppConfig} config
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleAuthRefresh(authService, config, req, res) {
  const rawCookie = req.cookies?.[REFRESH_COOKIE_NAME];
  const rawRefreshToken = typeof rawCookie === 'string' ? rawCookie : undefined;
  try {
    const result = await authService.refresh({ rawRefreshToken });
    setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt, config);
    return sendSuccess(res, { accessToken: result.accessToken });
  } catch (err) {
    clearRefreshCookie(res, config);
    throw err;
  }
}

/**
 * @param {AuthService} authService
 * @param {AppConfig} config
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleAcceptInvite(authService, config, req, res) {
  const body = getValidated(req, 'body', acceptInviteSchema);
  const result = await authService.acceptInvite({ ...body, requestId: getRequestId(req) });
  return sendNewSession(res, result, config);
}

/**
 * @param {ReturnType<typeof createAuthService>} authService
 * @param {AppConfig} config
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleAuthLogin(authService, config, req, res) {
  const body = getValidated(req, 'body', loginSchema);
  const result = await authService.login(body);
  setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt, config);
  return sendSuccess(res, {
    accessToken: result.accessToken,
    user: result.user,
    organization: result.organization,
    permissions: result.permissions,
  });
}

/**
 * @param {ReturnType<typeof createAuthService>} authService
 * @param {AppConfig} config
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleAuthLogout(authService, config, req, res) {
  const rawCookie = req.cookies?.[REFRESH_COOKIE_NAME];
  const rawRefreshToken = typeof rawCookie === 'string' ? rawCookie : undefined;
  await authService.logout({ rawRefreshToken });
  clearRefreshCookie(res, config);
  return sendSuccess(res, { loggedOut: true });
}

/**
 * @param {ReturnType<typeof createAuthService>} authService
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleAuthMe(authService, req, res) {
  const result = await authService.getMe({
    userId: req.user?.userId ?? '',
    orgId: req.user?.orgId ?? '',
  });
  return sendSuccess(res, result);
}

/**
 * @param {AppConfig} config
 * @param {{ userSocketEvents?: import('./passwordResetService.js').UserSocketEventsPort | null }} [deps]
 */
export function createAuthController(config, { userSocketEvents = null } = {}) {
  const authService = createAuthService(config);

  return {
    register: (/** @type {AuthenticatedRequest} */ req, /** @type {ExpressResponse} */ res) =>
      handleAuthRegister(authService, config, req, res),
    login: (/** @type {AuthenticatedRequest} */ req, /** @type {ExpressResponse} */ res) =>
      handleAuthLogin(authService, config, req, res),
    refresh: (/** @type {AuthenticatedRequest} */ req, /** @type {ExpressResponse} */ res) =>
      handleAuthRefresh(authService, config, req, res),
    logout: (/** @type {AuthenticatedRequest} */ req, /** @type {ExpressResponse} */ res) =>
      handleAuthLogout(authService, config, req, res),
    acceptInvite: (/** @type {AuthenticatedRequest} */ req, /** @type {ExpressResponse} */ res) =>
      handleAcceptInvite(authService, config, req, res),
    me: (/** @type {AuthenticatedRequest} */ req, /** @type {ExpressResponse} */ res) =>
      handleAuthMe(authService, req, res),
    /** G3: end every session of the caller, on every device. */
    logoutAll: async (
      /** @type {AuthenticatedRequest} */ req,
      /** @type {ExpressResponse} */ res
    ) => {
      const result = await logoutEverywhere(
        { userId: req.user?.userId ?? '', orgId: req.user?.orgId ?? '' },
        { userSocketEvents }
      );
      clearRefreshCookie(res, config);
      return sendSuccess(res, { loggedOut: true, ...result });
    },
  };
}
