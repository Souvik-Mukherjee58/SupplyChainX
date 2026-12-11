import { useCallback, useEffect, useState } from 'react';
import { apiRequest, refreshAccessToken, setAccessToken, setOnAuthFailure } from '../api/client.js';
import { AuthContext } from './hooks.js';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [organization, setOrganization] = useState(null);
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
        const me = await apiRequest('/auth/me', { skipAuthRetry: true });
        if (active) {
          setUser(me.data.user);
          setOrganization(me.data.organization);
          setPermissions(me.data.permissions);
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

  const applyAuthData = useCallback((data) => {
    setAccessToken(data.accessToken);
    setUser(data.user);
    setOrganization(data.organization);
    setPermissions(data.permissions);
  }, []);

  const login = useCallback(
    async (credentials) => {
      const res = await apiRequest('/auth/login', {
        method: 'POST',
        body: credentials,
        skipAuthRetry: true,
      });
      applyAuthData(res.data);
      return res.data;
    },
    [applyAuthData]
  );

  const register = useCallback(
    async (payload) => {
      const res = await apiRequest('/auth/register', {
        method: 'POST',
        body: payload,
        skipAuthRetry: true,
      });
      applyAuthData(res.data);
      return res.data;
    },
    [applyAuthData]
  );

  const acceptInvite = useCallback(
    async (payload) => {
      const res = await apiRequest('/auth/accept-invite', {
        method: 'POST',
        body: payload,
        skipAuthRetry: true,
      });
      applyAuthData(res.data);
      return res.data;
    },
    [applyAuthData]
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST', skipAuthRetry: true });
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
