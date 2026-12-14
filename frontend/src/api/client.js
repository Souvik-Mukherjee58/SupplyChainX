// Purpose: Single HTTP client: in-memory access token, one shared refresh, timeouts and typed ApiError.
// @ts-check
/// <reference types="vite/client" />
import { errorCode } from '../shared/errorCodes.js';

/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */

const API_BASE = import.meta.env?.['VITE_API_URL'] || 'http://localhost:4000/api/v1';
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
 * @param {AbortSignal | undefined} externalSignal
 * @param {number} timeoutMs
 */
function createLinkedSignal(externalSignal, timeoutMs) {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer =
    timeoutMs > 0
      ? setTimeout(
          () => controller.abort(new DOMException('Request timeout', 'AbortError')),
          timeoutMs
        )
      : null;

  return {
    signal: controller.signal,
    cleanup() {
      if (timer !== null) clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    },
  };
}

/**
 * @param {string} path
 * @param {() => RequestInit} buildRequestInit
 * @param {{ skipAuthRetry?: boolean, signal?: AbortSignal | undefined, timeoutMs?: number }} [opts]
 * @returns {Promise<Response>}
 */
async function fetchWithAuthRetry(
  path,
  buildRequestInit,
  { skipAuthRetry = false, signal, timeoutMs = DEFAULT_TIMEOUT_MS } = {}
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

  if (shouldAttemptRefresh(res.status, path, skipAuthRetry)) {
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
 * @param {Response} res
 * @param {ApiEnvelope<unknown> | null} payload
 * @param {string} fallbackCode
 * @param {string} fallbackMsg
 * @returns {ApiError}
 */
function buildResponseError(res, payload, fallbackCode, fallbackMsg) {
  const errInfo = payload?.error;
  const code = errInfo?.code || fallbackCode;
  const message = errInfo?.message || `${fallbackMsg} (${res.status})`;
  return new ApiError(res.status, code, message, errInfo?.details ?? null);
}

/**
 * @template T
 * @param {Response} res
 * @param {string} fallbackCode
 * @param {string} fallbackMsg
 * @returns {Promise<ApiEnvelope<T>>}
 */
async function parseApiJson(res, fallbackCode, fallbackMsg) {
  const payload = /** @type {ApiEnvelope<T> | null} */ (await res.json().catch(() => null));
  if (res.ok && payload && payload.success) return payload;
  throw buildResponseError(res, payload, fallbackCode, fallbackMsg);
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
