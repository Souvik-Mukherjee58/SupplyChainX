// Purpose: Context objects and accessor hooks, separated so providers stay fast-refresh friendly.
// @ts-check
import { createContext, useContext } from 'react';

/** @typedef {import('../types/api.js').AuthSessionPayload} AuthSessionPayload */
/** @typedef {import('../types/api.js').OrgDto} OrgDto */
/** @typedef {import('../types/api.js').PermissionsMap} PermissionsMap */
/** @typedef {import('../types/api.js').UserDto} UserDto */

/**
 * @typedef {object} AuthContextValue
 * @property {UserDto | null} user
 * @property {OrgDto | null} organization
 * @property {PermissionsMap | null} permissions
 * @property {boolean} bootstrapping
 * @property {boolean} isAuthenticated
 * @property {(credentials: { email: string, password: string }) => Promise<AuthSessionPayload>} login
 * @property {(payload: { orgName: string, name: string, email: string, password: string }) => Promise<AuthSessionPayload>} register
 * @property {(payload: { token: string, name: string, password: string }) => Promise<AuthSessionPayload>} acceptInvite
 * @property {() => Promise<void>} logout
 * @property {() => Promise<void>} [reloadSession] G11: reload the token and permissions
 */

/**
 * @typedef {object} ThemeContextValue
 * @property {import('./themePreference.js').ThemePreference} preference what the user chose
 * @property {import('./themePreference.js').ResolvedTheme} theme what is shown ('system' resolved)
 * @property {boolean} highContrast
 * @property {(next: import('./themePreference.js').ThemePreference) => void} setPreference
 * @property {(on: boolean) => void} setHighContrast
 */

/** @param {AuthContextValue | null} [initial] */
function makeAuthContext(initial = null) {
  return createContext(initial);
}

/** @param {ThemeContextValue | null} [initial] */
function makeThemeContext(initial = null) {
  return createContext(initial);
}

export const AuthContext = makeAuthContext();
export const ThemeContext = makeThemeContext();

/** @returns {AuthContextValue} */
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** @returns {ThemeContextValue} */
export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
