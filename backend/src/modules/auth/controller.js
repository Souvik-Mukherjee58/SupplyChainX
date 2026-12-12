// @ts-check
import { getValidated } from '../../middleware/validate.js';
import { getRequestId, sendSuccess } from '../../utils/envelope.js';
import { acceptInviteSchema, loginSchema, registerSchema } from './schema.js';
import { createAuthService } from './service.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../../types/common.js').ExpressResponse} ExpressResponse */

const REFRESH_COOKIE_NAME = 'refreshToken';

/**
 * @param {ExpressResponse} res
 * @param {string} token
 * @param {Date} expiresAt
 * @param {AppConfig} config
 */
function setRefreshCookie(res, token, expiresAt, config) {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.NODE_ENV === 'production',
    expires: expiresAt,
    path: '/api/v1/auth',
  });
}

/**
 * @param {ExpressResponse} res
 * @param {AppConfig} config
 */
function clearRefreshCookie(res, config) {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.NODE_ENV === 'production',
    path: '/api/v1/auth',
  });
}

/** @typedef {ReturnType<typeof createAuthService>} AuthService */

/**
 * @param {AuthService} authService
 * @param {AppConfig} config
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 */
async function handleAuthRegister(authService, config, req, res) {
  const body = getValidated(req, 'body', registerSchema);
  const result = await authService.register({ ...body, requestId: getRequestId(req) });
  setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt, config);
  return sendSuccess(
    res,
    {
      accessToken: result.accessToken,
      user: result.user,
      organization: result.organization,
      permissions: result.permissions,
    },
    {},
    201
  );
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
  setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt, config);
  return sendSuccess(
    res,
    {
      accessToken: result.accessToken,
      user: result.user,
      organization: result.organization,
      permissions: result.permissions,
    },
    {},
    201
  );
}

/** @param {AppConfig} config */
export function createAuthController(config) {
  const authService = createAuthService(config);

  return {
    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    register: (req, res) => handleAuthRegister(authService, config, req, res),

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async login(req, res) {
      const body = getValidated(req, 'body', loginSchema);
      const result = await authService.login(body);
      setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt, config);
      return sendSuccess(res, {
        accessToken: result.accessToken,
        user: result.user,
        organization: result.organization,
        permissions: result.permissions,
      });
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    refresh: (req, res) => handleAuthRefresh(authService, config, req, res),

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async logout(req, res) {
      const rawCookie = req.cookies?.[REFRESH_COOKIE_NAME];
      const rawRefreshToken = typeof rawCookie === 'string' ? rawCookie : undefined;
      await authService.logout({ rawRefreshToken });
      clearRefreshCookie(res, config);
      return sendSuccess(res, { loggedOut: true });
    },

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    acceptInvite: (req, res) => handleAcceptInvite(authService, config, req, res),

    /**
     * @param {AuthenticatedRequest} req
     * @param {ExpressResponse} res
     */
    async me(req, res) {
      const result = await authService.getMe({
        userId: req.user?.userId ?? '',
        orgId: req.user?.orgId ?? '',
      });
      return sendSuccess(res, result);
    },
  };
}
