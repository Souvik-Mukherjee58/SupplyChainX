// Purpose: Single HTTP client: in-memory access token, one shared refresh, timeouts and typed ApiError.
// @ts-check
/// <reference types="vite/client" />
import { errorCode } from '@supplychainx/shared/errorCodes';
import { ApiError, createLinkedSignal, parseApiJson, readJsonOrNull } from './http.js';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */

/** Base URL of the API, from VITE_API_URL at build time. */
export const API_BASE = import.meta.env['VITE_API_URL'] || 'http://localhost:4000/api/v1';
const DEFAULT_TIMEOUT_MS = 15000;

// Access token lives ONLY in memory (never localStorage/sessionStorage)
/** @type {string | null} */
let inMemoryAccessToken = null;
/** @type {Promise<string> | null} */
let refreshPromise = null;
/** @type {(() => void) | null} */
let onAuthFailureCallback = null;

/**
 * @param {string | null | undefined} token
 */
export function setAccessToken(token) {
  inMemoryAccessToken = token || null;
}

/**
 * @returns {string | null}
 */
export function getAccessToken() {
  return inMemoryAccessToken;
}

/**
 * @param {(() => void) | null} cb
 */
export function setOnAuthFailure(cb) {
  onAuthFailureCallback = cb;
}

/**
 * @returns {Promise<string>}
 */
/** Name of the browser-wide lock that serialises refreshes across tabs (ADR-037). */
const REFRESH_LOCK = 'supplychainx-auth-refresh';

/**
 * Run `task` holding the cross-tab refresh lock when the Web Locks API exists. The server rotates
 * the refresh token on each use and treats a second use as reuse (F6), so two tabs refreshing at
 * once would sign the user out; with the lock the second tab waits and uses the new cookie.
 * @template T
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
async function withRefreshLock(task) {
  const locks = globalThis.navigator?.locks;
  if (!locks?.request) return task();
  return await locks.request(REFRESH_LOCK, task);
}

const postRefresh = () =>
  fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'include' });

export async function refreshAccessToken() {
  if (!refreshPromise) {
    // A reply lost in transit (fetch rejects: no response) is retried once, still holding the
    // lock. The cookie is then unchanged, and the server accepts it again for a short window
    // while its successor is unused (A2, ADR-055). An answer the server gave is never retried.
    refreshPromise = withRefreshLock(() => postRefresh().catch(() => postRefresh()))
      .then(async (res) => {
        const body = await readJsonOrNull(res);
        if (!res.ok || !body?.success) {
          setAccessToken(null);
          throw new ApiError(
            res.status,
            body?.error?.code || errorCode('UNAUTHORIZED'),
            body?.error?.message || 'Session expired'
          );
        }
        setAccessToken(body.data.accessToken);
        return String(body.data.accessToken);
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

/**
 * @param {Record<string, string>} extraHeaders
 * @param {boolean} hasJsonBody
 * @returns {Record<string, string>}
 */
function buildAuthHeaders(extraHeaders, hasJsonBody) {
  return {
    ...(hasJsonBody ? { 'Content-Type': 'application/json' } : {}),
    ...(inMemoryAccessToken ? { Authorization: `Bearer ${inMemoryAccessToken}` } : {}),
    ...extraHeaders,
  };
}

/**
 * Login and register answer 401 for bad credentials; refreshing there would be meaningless.
 * @param {string} path
 * @returns {boolean}
 */
function isCredentialEndpoint(path) {
  return path.startsWith('/auth/login') || path.startsWith('/auth/register');
}

/**
 * @param {string} path
 * @param {() => RequestInit} buildRequestInit
 * A 401 triggers one shared refresh and one retry, except on the credential endpoints or when
 * the caller opts out (the other auth calls pass skipAuthRetry).
 * @param {{ skipAuthRetry: boolean, signal?: AbortSignal | undefined, timeoutMs?: number }} opts
 * @returns {Promise<Response>}
 */
async function fetchWithAuthRetry(
  path,
  buildRequestInit,
  { skipAuthRetry, signal, timeoutMs = DEFAULT_TIMEOUT_MS }
) {
  const linked = createLinkedSignal(signal, timeoutMs);
  /** @type {Response} */
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...buildRequestInit(),
      credentials: 'include',
      signal: linked.signal,
    });
  } finally {
    linked.cleanup();
  }

  if (res.status === 401 && !skipAuthRetry && !isCredentialEndpoint(path)) {
    try {
      await refreshAccessToken();
      return fetchWithAuthRetry(path, buildRequestInit, {
        skipAuthRetry: true,
        ...(signal ? { signal } : {}),
        timeoutMs,
      });
    } catch (err) {
      if (onAuthFailureCallback) onAuthFailureCallback();
      throw err;
    }
  }
  return res;
}

/**
 * @template T
 * @param {string} path
 * @param {{
 *   method?: string,
 *   body?: unknown,
 *   headers?: Record<string, string>,
 *   skipAuthRetry?: boolean,
 *   signal?: AbortSignal | undefined,
 *   timeoutMs?: number
 * }} [options]
 * @returns {Promise<ApiEnvelope<T>>}
 */
export async function apiRequest(path, options = {}) {
  const {
    method = 'GET',
    body,
    headers: extraHeaders = {},
    skipAuthRetry = false,
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;
  const serialized = body !== undefined ? JSON.stringify(body) : undefined;
  const res = await fetchWithAuthRetry(
    path,
    () => ({
      method,
      headers: buildAuthHeaders(extraHeaders, body !== undefined),
      ...(serialized !== undefined ? { body: serialized } : {}),
    }),
    { skipAuthRetry, ...(signal ? { signal } : {}), timeoutMs }
  );
  return parseApiJson(res, errorCode('REQUEST_FAILED'), 'Request failed');
}

/**
 * @template T
 * @param {string} path
 * @param {{ file: File, docType?: string, skipAuthRetry?: boolean, signal?: AbortSignal | undefined }} params
 * @returns {Promise<ApiEnvelope<T>>}
 */
export async function apiUploadFile(
  path,
  { file, docType = 'compliance', skipAuthRetry = false, signal }
) {
  const formData = new FormData();
  formData.append('file', file, file.name || 'document');
  formData.append('docType', docType);

  const res = await fetchWithAuthRetry(
    path,
    () => ({
      method: 'POST',
      headers: buildAuthHeaders({}, false),
      body: formData,
    }),
    { skipAuthRetry, ...(signal ? { signal } : {}) }
  );
  return parseApiJson(res, errorCode('UPLOAD_FAILED'), 'Upload failed');
}

/**
 * @param {string} path
 * @param {{ skipAuthRetry?: boolean, signal?: AbortSignal | undefined }} [options]
 */
export async function apiFetchRaw(path, { skipAuthRetry = false, signal } = {}) {
  const res = await fetchWithAuthRetry(
    path,
    () => ({ method: 'GET', headers: buildAuthHeaders({}, false) }),
    { skipAuthRetry, ...(signal ? { signal } : {}) }
  );
  if (!res.ok) {
    throw new ApiError(
      res.status,
      errorCode('DOWNLOAD_FAILED'),
      `Download failed with status ${res.status}`
    );
  }
  return res;
}
