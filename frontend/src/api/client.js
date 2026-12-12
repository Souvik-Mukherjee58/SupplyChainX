// @ts-check
/// <reference types="vite/client" />

const API_BASE = import.meta.env?.VITE_API_URL || 'http://localhost:4000/api/v1';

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

export class ApiError extends Error {
  /**
   * @param {number} status
   * @param {string} code
   * @param {string} message
   * @param {unknown} [details]
   */
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * @returns {Promise<string>}
 */
export async function refreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!res.ok || !body?.success) {
          setAccessToken(null);
          throw new ApiError(
            res.status,
            body?.error?.code || 'UNAUTHORIZED',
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
 * @param {Record<string, string>} [extraHeaders]
 * @param {boolean} [hasJsonBody]
 * @returns {Record<string, string>}
 */
function buildAuthHeaders(extraHeaders = {}, hasJsonBody = false) {
  return {
    ...(hasJsonBody ? { 'Content-Type': 'application/json' } : {}),
    ...(inMemoryAccessToken ? { Authorization: `Bearer ${inMemoryAccessToken}` } : {}),
    ...extraHeaders,
  };
}

/**
 * @param {number} status
 * @param {string} path
 * @param {boolean} skipAuthRetry
 * @returns {boolean}
 */
function shouldAttemptRefresh(status, path, skipAuthRetry) {
  return (
    status === 401 &&
    !skipAuthRetry &&
    !path.startsWith('/auth/login') &&
    !path.startsWith('/auth/register')
  );
}

/**
 * @param {string} path
 * @param {() => RequestInit} buildRequestInit
 * @param {boolean} [skipAuthRetry]
 * @returns {Promise<Response>}
 */
async function fetchWithAuthRetry(path, buildRequestInit, skipAuthRetry = false) {
  const res = await fetch(`${API_BASE}${path}`, {
    ...buildRequestInit(),
    credentials: 'include',
  });

  if (shouldAttemptRefresh(res.status, path, skipAuthRetry)) {
    try {
      await refreshAccessToken();
      return fetchWithAuthRetry(path, buildRequestInit, true);
    } catch (err) {
      if (onAuthFailureCallback) onAuthFailureCallback();
      throw err;
    }
  }
  return res;
}

/**
 * @param {Response} res
 * @param {string} fallbackCode
 * @param {string} fallbackMsg
 */
async function parseApiJson(res, fallbackCode, fallbackMsg) {
  const payload = await res.json().catch(() => null);
  if (res.ok && payload?.success) return payload;
  const errInfo = payload?.error ?? {};
  throw new ApiError(
    res.status,
    errInfo.code ?? fallbackCode,
    errInfo.message ?? `${fallbackMsg} (${res.status})`,
    errInfo.details ?? null
  );
}

/**
 * @param {string} path
 * @param {{ method?: string, body?: unknown, headers?: Record<string, string>, skipAuthRetry?: boolean }} [options]
 */
export async function apiRequest(path, options = {}) {
  const { method = 'GET', body, headers: extraHeaders = {}, skipAuthRetry = false } = options;
  const serialized = body !== undefined ? JSON.stringify(body) : undefined;
  const res = await fetchWithAuthRetry(
    path,
    () => ({
      method,
      headers: buildAuthHeaders(extraHeaders, body !== undefined),
      ...(serialized !== undefined ? { body: serialized } : {}),
    }),
    skipAuthRetry
  );
  return parseApiJson(res, 'REQUEST_FAILED', 'Request failed');
}

/**
 * @param {string} path
 * @param {{ file: File, docType?: string, skipAuthRetry?: boolean }} params
 */
export async function apiUploadFile(path, { file, docType = 'compliance', skipAuthRetry = false }) {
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
    skipAuthRetry
  );
  return parseApiJson(res, 'UPLOAD_FAILED', 'Upload failed');
}

/**
 * @param {string} path
 * @param {{ skipAuthRetry?: boolean }} [options]
 */
export async function apiFetchRaw(path, { skipAuthRetry = false } = {}) {
  const res = await fetchWithAuthRetry(
    path,
    () => ({ method: 'GET', headers: buildAuthHeaders({}, false) }),
    skipAuthRetry
  );
  if (!res.ok) {
    throw new ApiError(res.status, 'DOWNLOAD_FAILED', `Download failed with status ${res.status}`);
  }
  return res;
}
