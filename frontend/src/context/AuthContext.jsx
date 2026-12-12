// @ts-check
import { useCallback, useEffect, useState } from 'react';
import {
  acceptInviteRequest,
  fetchMeRequest,
  loginRequest,
  logoutRequest,
  registerRequest,
} from '../api/auth.js';
import { refreshAccessToken, setAccessToken, setOnAuthFailure } from '../api/client.js';
import { AuthContext } from './hooks.js';

/** @typedef {import('../types/api.js').AuthSessionPayload} AuthSessionPayload */
/** @typedef {import('../types/api.js').OrgDto} OrgDto */
/** @typedef {import('../types/api.js').PermissionsMap} PermissionsMap */
/** @typedef {import('../types/api.js').UserDto} UserDto */

/**
 * @param {{ children: import('react').ReactNode }} props
 */
export function AuthProvider({ children }) {
  /** @type {[UserDto | null, import('react').Dispatch<import('react').SetStateAction<UserDto | null>>]} */
  const [user, setUser] = useState(null);
  /** @type {[OrgDto | null, import('react').Dispatch<import('react').SetStateAction<OrgDto | null>>]} */
  const [organization, setOrganization] = useState(null);
  /** @type {[PermissionsMap | null, import('react').Dispatch<import('react').SetStateAction<PermissionsMap | null>>]} */
  const [permissions, setPermissions] = useState(null);
  const [bootstrapping, setBootstrapping] = useState(true);

  const clearAuth = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setOrganization(null);
    setPermissions(null);
  }, []);

  useEffect(() => {
    setOnAuthFailure(clearAuth);
    let active = true;

    async function bootstrap() {
      try {
        await refreshAccessToken();
        const me = await fetchMeRequest();
        if (active) {
          setUser(me.user);
          setOrganization(me.organization);
          setPermissions(me.permissions);
        }
      } catch {
        if (active) clearAuth();
      } finally {
        if (active) setBootstrapping(false);
      }
    }

    bootstrap();
    return () => {
      active = false;
    };
  }, [clearAuth]);

  const applyAuthData = useCallback((/** @type {AuthSessionPayload} */ data) => {
    setAccessToken(data.accessToken);
    setUser(data.user);
    setOrganization(data.organization);
    setPermissions(data.permissions);
  }, []);

  const login = useCallback(
    async (/** @type {{ email: string, password: string }} */ credentials) => {
      const data = await loginRequest(credentials);
      applyAuthData(data);
      return data;
    },
    [applyAuthData]
  );

  const register = useCallback(
    async (
      /** @type {{ orgName: string, name: string, email: string, password: string }} */ payload
    ) => {
      const data = await registerRequest(payload);
      applyAuthData(data);
      return data;
    },
    [applyAuthData]
  );

  const acceptInvite = useCallback(
    async (/** @type {{ token: string, name: string, password: string }} */ payload) => {
      const data = await acceptInviteRequest(payload);
      applyAuthData(data);
      return data;
    },
    [applyAuthData]
  );

  const logout = useCallback(async () => {
    try {
      await logoutRequest();
    } finally {
      clearAuth();
    }
  }, [clearAuth]);

  return (
    <AuthContext.Provider
      value={{
        user,
        organization,
        permissions,
        bootstrapping,
        isAuthenticated: Boolean(user),
        login,
        register,
        acceptInvite,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
