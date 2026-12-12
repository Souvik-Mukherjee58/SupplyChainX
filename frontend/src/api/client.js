// @ts-check
const API_BASE =
  /** @type {any} */ (import.meta).env?.VITE_API_URL || 'http://localhost:4000/api/v1';

// Access token lives ONLY in memory (never localStorage/sessionStorage)
let inMemoryAccessToken = null;
let refreshPromise = null;
let onAuthFailureCallback = null;

export function setAccessToken(token) {
  inMemoryAccessToken = token || null;
}

export function getAccessToken() {
  return inMemoryAccessToken;
}

export function setOnAuthFailure(cb) {
  onAuthFailureCallback = cb;
}

export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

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
        return body.data.accessToken;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

function buildAuthHeaders(extraHeaders = {}, hasJsonBody = false) {
  return {
    ...(hasJsonBody ? { 'Content-Type': 'application/json' } : {}),
    ...(inMemoryAccessToken ? { Authorization: `Bearer ${inMemoryAccessToken}` } : {}),
    ...extraHeaders,
  };
}

function shouldAttemptRefresh(status, path, skipAuthRetry) {
  return (
    status === 401 &&
    !skipAuthRetry &&
    !path.startsWith('/auth/login') &&
    !path.startsWith('/auth/register')
  );
}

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
 * @param {{ method?: string, body?: any, headers?: Record<string, string>, skipAuthRetry?: boolean }} [options]
 */
export async function apiRequest(path, options = {}) {
  const { method = 'GET', body, headers: extraHeaders = {}, skipAuthRetry = false } = options;
  const serialized = body !== undefined ? JSON.stringify(body) : undefined;
  const res = await fetchWithAuthRetry(
    path,
    () => ({
      method,
      headers: buildAuthHeaders(extraHeaders, body !== undefined),
      body: serialized,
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
