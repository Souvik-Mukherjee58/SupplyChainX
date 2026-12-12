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
 */

/**
 * @typedef {object} ThemeContextValue
 * @property {'light' | 'dark'} theme
 * @property {() => void} toggleTheme
 */

/** @type {AuthContextValue | null} */
const INITIAL_AUTH = null;

/** @type {ThemeContextValue | null} */
const INITIAL_THEME = null;

export const AuthContext = createContext(INITIAL_AUTH);

export const ThemeContext = createContext(INITIAL_THEME);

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
