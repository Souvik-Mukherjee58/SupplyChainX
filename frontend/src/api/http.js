// Purpose: Transport helpers (typed ApiError, envelope parsing, timeout-linked abort signals) with no token or refresh state.
// @ts-check
/** @template T @typedef {import('../types/api.js').ApiEnvelope<T>} ApiEnvelope */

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
 * @param {AbortSignal | undefined} externalSignal
 * @param {number} timeoutMs
 */
export function createLinkedSignal(externalSignal, timeoutMs) {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) {
    controller.abort(externalSignal.reason);
  } else {
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  }
  // clearTimeout(undefined) is a no-op, so cleanup needs no branch for "no timer".
  const timer =
    timeoutMs > 0
      ? setTimeout(
          () => controller.abort(new DOMException('Request timeout', 'AbortError')),
          timeoutMs
        )
      : undefined;

  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

/**
 * The parsed JSON body, or null when the body is empty or not JSON.
 * @param {Response} res
 * @returns {Promise<any>}
 */
export function readJsonOrNull(res) {
  return res.json().catch(() => null);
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
export async function parseApiJson(res, fallbackCode, fallbackMsg) {
  const payload = /** @type {ApiEnvelope<T> | null} */ (await readJsonOrNull(res));
  if (res.ok && payload && payload.success) return payload;
  throw buildResponseError(res, payload, fallbackCode, fallbackMsg);
}
