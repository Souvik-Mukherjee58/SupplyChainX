import { sendSuccess } from '../../utils/envelope.js';
import { createAuthService } from './service.js';

const REFRESH_COOKIE_NAME = 'refreshToken';

function setRefreshCookie(res, token, expiresAt, config) {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.NODE_ENV === 'production',
    expires: expiresAt,
    path: '/api/v1/auth',
  });
}

function clearRefreshCookie(res, config) {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.NODE_ENV === 'production',
    path: '/api/v1/auth',
  });
}

export function createAuthController(config) {
  const authService = createAuthService(config);

  return {
    async register(req, res) {
      const result = await authService.register({
        ...req.validated.body,
        requestId: req.id,
      });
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
    },

    async login(req, res) {
      const result = await authService.login(req.validated.body);
      setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt, config);
      return sendSuccess(res, {
        accessToken: result.accessToken,
        user: result.user,
        organization: result.organization,
        permissions: result.permissions,
      });
    },

    async refresh(req, res) {
      const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
      try {
        const result = await authService.refresh({ rawRefreshToken });
        setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt, config);
        return sendSuccess(res, { accessToken: result.accessToken });
      } catch (err) {
        clearRefreshCookie(res, config);
        throw err;
      }
    },

    async logout(req, res) {
      const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
      await authService.logout({ rawRefreshToken });
      clearRefreshCookie(res, config);
      return sendSuccess(res, { loggedOut: true });
    },

    async acceptInvite(req, res) {
      const result = await authService.acceptInvite({
        ...req.validated.body,
        requestId: req.id,
      });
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
    },

    async me(req, res) {
      const result = await authService.getMe({
        userId: req.user.userId,
        orgId: req.user.orgId,
      });
      return sendSuccess(res, result);
    },
  };
}
