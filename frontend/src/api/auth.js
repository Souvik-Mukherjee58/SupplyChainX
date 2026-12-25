// Purpose: Auth API calls (login, register, invite, password reset, logout, me) isolated from the generic client.
// @ts-check
import { apiRequest } from './client.js';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */
/** @typedef {import('../types/api.js').AuthSessionPayload} AuthSessionPayload */
/** @typedef {import('../types/api.js').MePayload} MePayload */

/** @returns {Promise<MePayload>} */
export async function fetchMeRequest() {
  /** @type {ApiEnvelope<MePayload>} */
  const res = await apiRequest('/auth/me', { skipAuthRetry: true });
  return res.data;
}

/**
 * @param {{ email: string, password: string }} credentials
 * @returns {Promise<AuthSessionPayload>}
 */
export async function loginRequest(credentials) {
  /** @type {ApiEnvelope<AuthSessionPayload>} */
  const res = await apiRequest('/auth/login', { method: 'POST', body: credentials });
  return res.data;
}

/**
 * @param {{ orgName: string, name: string, email: string, password: string }} payload
 * @returns {Promise<AuthSessionPayload>}
 */
export async function registerRequest(payload) {
  /** @type {ApiEnvelope<AuthSessionPayload>} */
  const res = await apiRequest('/auth/register', { method: 'POST', body: payload });
  return res.data;
}

/**
 * @param {{ token: string, name: string, password: string }} payload
 * @returns {Promise<AuthSessionPayload>}
 */
export async function acceptInviteRequest(payload) {
  /** @type {ApiEnvelope<AuthSessionPayload>} */
  const res = await apiRequest('/auth/accept-invite', {
    method: 'POST',
    body: payload,
    skipAuthRetry: true,
  });
  return res.data;
}

/**
 * Ask for a password reset link. The API answers the same whether or not the email exists.
 * @param {{ email: string }} payload
 * @returns {Promise<void>}
 */
export async function requestPasswordResetRequest(payload) {
  await apiRequest('/auth/password-reset/request', {
    method: 'POST',
    body: payload,
    skipAuthRetry: true,
  });
}

/**
 * Set a new password with the token from a reset link.
 * @param {{ token: string, password: string }} payload
 * @returns {Promise<void>}
 */
export async function confirmPasswordResetRequest(payload) {
  await apiRequest('/auth/password-reset/confirm', {
    method: 'POST',
    body: payload,
    skipAuthRetry: true,
  });
}

/** @returns {Promise<void>} */
export async function logoutRequest() {
  await apiRequest('/auth/logout', { method: 'POST', skipAuthRetry: true });
}
