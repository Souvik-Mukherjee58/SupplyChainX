// Purpose: Auth API calls (login, register, invite, logout, me) isolated from the generic client.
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
  const res = await apiRequest('/auth/login', {
    method: 'POST',
    body: credentials,
    skipAuthRetry: true,
  });
  return res.data;
}

/**
 * @param {{ orgName: string, name: string, email: string, password: string }} payload
 * @returns {Promise<AuthSessionPayload>}
 */
export async function registerRequest(payload) {
  /** @type {ApiEnvelope<AuthSessionPayload>} */
  const res = await apiRequest('/auth/register', {
    method: 'POST',
    body: payload,
    skipAuthRetry: true,
  });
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

/** @returns {Promise<void>} */
export async function logoutRequest() {
  await apiRequest('/auth/logout', { method: 'POST', skipAuthRetry: true });
}
