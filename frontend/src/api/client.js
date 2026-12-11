const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000/api/v1';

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

export async function apiRequest(path, options = {}) {
  const { method = 'GET', body, skipAuthRetry = false } = options;

  const headers = {
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(inMemoryAccessToken ? { Authorization: `Bearer ${inMemoryAccessToken}` } : {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (
    res.status === 401 &&
    !skipAuthRetry &&
    !path.startsWith('/auth/login') &&
    !path.startsWith('/auth/register')
  ) {
    try {
      await refreshAccessToken();
      return apiRequest(path, { ...options, skipAuthRetry: true });
    } catch (err) {
      if (onAuthFailureCallback) onAuthFailureCallback();
      throw err;
    }
  }

  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload?.success) {
    throw new ApiError(
      res.status,
      payload?.error?.code || 'REQUEST_FAILED',
      payload?.error?.message || `Request failed with status ${res.status}`,
      payload?.error?.details || null
    );
  }

  return payload;
}
