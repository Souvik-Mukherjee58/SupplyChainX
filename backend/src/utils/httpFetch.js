// Purpose: The ML readiness probe, under a hard timeout so a slow ML service cannot hang /ready (ML calls themselves use integrations/mlHttp.js).
// @ts-check
/**
 * Performs an outbound HTTP call with a hard timeout and optional X-Request-Id propagation.
 * @param {typeof globalThis.fetch} fetchImpl
 * @param {string} url
 * @param {Omit<RequestInit, 'headers'> & { headers?: Record<string, string>, requestId?: string | null, timeoutMs?: number }} [options]
 */
async function fetchWithTimeout(fetchImpl, url, options = {}) {
  const { requestId = null, timeoutMs = 5000, headers = {}, ...rest } = options;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error(`Request timed out after ${timeoutMs}ms`)),
    timeoutMs
  );

  /** @type {Record<string, string>} */
  const mergedHeaders = {
    ...headers,
    ...(requestId ? { 'X-Request-Id': String(requestId) } : {}),
  };

  try {
    return await fetchImpl(url, {
      ...rest,
      headers: mergedHeaders,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks ML service readiness via GET /health within a bounded timeout.
 * @param {string} mlServiceUrl
 * @param {typeof globalThis.fetch} [fetchImpl]
 * @param {number} [timeoutMs]
 */
export async function checkMlReady(mlServiceUrl, fetchImpl = globalThis.fetch, timeoutMs = 1500) {
  if (!mlServiceUrl || typeof fetchImpl !== 'function') {
    throw new Error('ML service configuration missing');
  }
  const res = await fetchWithTimeout(fetchImpl, `${mlServiceUrl}/health`, {
    method: 'GET',
    timeoutMs,
  });
  if (!res.ok) {
    throw new Error(`ML service health returned HTTP ${res.status}`);
  }
  return 'up';
}
