// Purpose: Auth session provider: bootstraps from the refresh cookie and exposes user, permissions and logout.
// @ts-check
import { useQueryClient } from '@tanstack/react-query';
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

/** @returns {UserDto | null} */
const nullUser = () => null;
/** @returns {OrgDto | null} */
const nullOrg = () => null;
/** @returns {PermissionsMap | null} */
const nullPermissions = () => null;

/**
 * @param {{
 *   isActive: () => boolean,
 *   onLoaded: (me: import('../types/api.js').MePayload) => void,
 *   onClear: () => void,
 *   onDone: () => void
 * }} params
 */
async function restoreAuthSession({ isActive, onLoaded, onClear, onDone }) {
  try {
    await refreshAccessToken();
    const me = await fetchMeRequest();
    if (isActive()) onLoaded(me);
  } catch {
    if (isActive()) onClear();
  } finally {
    if (isActive()) onDone();
  }
}

/**
 * @param {(data: AuthSessionPayload) => void} applyAuthData
 * @param {() => void} clearAuth
 */
function useAuthActions(applyAuthData, clearAuth) {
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

  return { login, register, acceptInvite, logout };
}

/**
 * The signed-in session's state, and the two ways it changes. Both drop the query cache: cached
 * server data belongs to the signed-in user (audit A7).
 */
function useSessionState() {
  const [user, setUser] = useState(nullUser);
  const [organization, setOrganization] = useState(nullOrg);
  const [permissions, setPermissions] = useState(nullPermissions);
  const [bootstrapping, setBootstrapping] = useState(true);

  const queryClient = useQueryClient();
  const clearAuth = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setOrganization(null);
    setPermissions(null);
    queryClient.clear();
  }, [queryClient]);

  const applyAuthData = useCallback(
    (/** @type {AuthSessionPayload} */ data) => {
      queryClient.clear();
      setAccessToken(data.accessToken);
      setUser(data.user);
      setOrganization(data.organization);
      setPermissions(data.permissions);
    },
    [queryClient]
  );

  return {
    user,
    organization,
    permissions,
    bootstrapping,
    setUser,
    setOrganization,
    setPermissions,
    setBootstrapping,
    clearAuth,
    applyAuthData,
  };
}

/** @param {{ children: import('react').ReactNode }} props */
export function AuthProvider({ children }) {
  const {
    user,
    organization,
    permissions,
    bootstrapping,
    setUser,
    setOrganization,
    setPermissions,
    setBootstrapping,
    clearAuth,
    applyAuthData,
  } = useSessionState();

  useEffect(() => {
    setOnAuthFailure(clearAuth);
    let active = true;
    restoreAuthSession({
      isActive: () => active,
      onLoaded: (me) => {
        setUser(me.user);
        setOrganization(me.organization);
        setPermissions(me.permissions);
      },
      onClear: clearAuth,
      onDone: () => setBootstrapping(false),
    });
    return () => {
      active = false;
    };
  }, [clearAuth, setUser, setOrganization, setPermissions, setBootstrapping]);

  const actions = useAuthActions(applyAuthData, clearAuth);
  // G11: after a role change pushed by the server, reload the token and the permissions.
  const reloadSession = useCallback(async () => {
    await refreshAccessToken();
    const me = await fetchMeRequest();
    setUser(me.user);
    setOrganization(me.organization);
    setPermissions(me.permissions);
  }, [setUser, setOrganization, setPermissions]);

  return (
    <AuthContext.Provider
      value={{
        user,
        organization,
        permissions,
        bootstrapping,
        isAuthenticated: Boolean(user),
        reloadSession,
        ...actions,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
