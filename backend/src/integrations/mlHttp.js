// Purpose: One call to the ML service under one deadline (H4): connect, headers and body all count against ML_TIMEOUT_MS, and the request is cancelled when it expires. A malformed, truncated or schema-invalid answer is an ML failure (a bad response), never the caller's fault, and is counted.
// @ts-check
import { observeMlBadResponse, observeMlPrediction } from '../observability/mlMetrics.js';

/** @typedef {import('../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../types/common.js').FetchFn} FetchFn */

/**
 * @template T
 * @typedef {(
 *   | { outcome: 'ok', status: number, data: T, durationSec: number }
 *   | { outcome: 'http_error', status: number, durationSec: number }
 *   | { outcome: 'unreachable', error: unknown, timedOut: boolean, durationSec: number }
 *   | { outcome: 'bad_response', reason: 'invalid_json' | 'schema_mismatch', error: unknown, durationSec: number }
 * )} MlCallResult
 */

/** A zod-like schema: only safeParse is used, so callers pass their contract schema. */
/**
 * @template T
 * @typedef {{ safeParse: (value: unknown) => { success: true, data: T } | { success: false, error: unknown } }} ResponseSchema
 */

const DEFAULT_TIMEOUT_MS = 5000;

/** @param {bigint} startNs */
const secondsSince = (startNs) => Number(process.hrtime.bigint() - startNs) / 1e9;

/**
 * @param {string} text
 * @returns {{ ok: true, value: unknown } | { ok: false, error: unknown }}
 */
function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Read the whole body as parsed JSON. Injected fetch implementations (FetchFn) may return a
 * minimal response with only `json()`; a real Response is read as text first, so a truncated
 * or non-JSON body is reported as such rather than thrown from inside fetch.
 * @param {Response} response
 * @returns {Promise<{ ok: true, value: unknown } | { ok: false, error: unknown }>}
 */
async function readJsonBody(response) {
  if (typeof response.text === 'function') return parseJson(await response.text());
  try {
    return { ok: true, value: await response.json() };
  } catch (error) {
    if (error instanceof SyntaxError) return { ok: false, error };
    throw error;
  }
}

/**
 * POST `payload` to the ML service and read the whole answer before the deadline.
 * Non-2xx answers are not read (their body is cancelled). Metrics: every call is observed with
 * its outcome (`ok`, `http_<status>`, `error` for unreachable or timed out, `bad_response`), and
 * bad responses are also counted by reason.
 * @template T
 * @param {{
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   path: string,
 *   payload: unknown,
 *   model: string,
 *   schema: ResponseSchema<T>,
 *   requestId?: string | null
 * }} params
 * @returns {Promise<MlCallResult<T>>}
 */
export async function postMl({
  config,
  fetchImpl,
  path,
  payload,
  model,
  schema,
  requestId = null,
}) {
  const timeoutMs = config.ML_TIMEOUT_MS || DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`ML request timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  const startNs = process.hrtime.bigint();
  /** @type {{ status: number, ok: boolean, body: { ok: true, value: unknown } | { ok: false, error: unknown } | null }} */
  let answer;
  try {
    const response = await fetchImpl(`${config.ML_SERVICE_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Token': config.ML_INTERNAL_TOKEN,
        ...(requestId ? { 'X-Request-Id': String(requestId) } : {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) await response.body?.cancel().catch(() => {});
    answer = {
      status: response.status,
      ok: response.ok,
      body: response.ok ? await readJsonBody(response) : null,
    };
  } catch (error) {
    const durationSec = secondsSince(startNs);
    observeMlPrediction({ model, outcome: 'error', durationSec });
    return { outcome: 'unreachable', error, timedOut, durationSec };
  } finally {
    clearTimeout(timer);
  }
  return settle({ answer, model, schema, durationSec: secondsSince(startNs) });
}

/**
 * Check a parsed body against the caller's schema.
 * @template T
 * @param {{ ok: true, value: unknown } | { ok: false, error: unknown }} parsed
 * @param {ResponseSchema<T>} schema
 * @returns {{ ok: true, data: T } | { ok: false, reason: 'invalid_json' | 'schema_mismatch', error: unknown }}
 */
function checkBody(parsed, schema) {
  if (!parsed.ok) return { ok: false, reason: 'invalid_json', error: parsed.error };
  const checked = schema.safeParse(parsed.value);
  return checked.success
    ? { ok: true, data: checked.data }
    : { ok: false, reason: 'schema_mismatch', error: checked.error };
}

/**
 * @template T
 * @param {{ answer: { status: number, ok: boolean, body: { ok: true, value: unknown } | { ok: false, error: unknown } | null }, model: string, schema: ResponseSchema<T>, durationSec: number }} params
 * @returns {MlCallResult<T>}
 */
function settle({ answer, model, schema, durationSec }) {
  if (!answer.ok || answer.body === null) {
    observeMlPrediction({ model, outcome: `http_${answer.status}`, durationSec });
    return { outcome: 'http_error', status: answer.status, durationSec };
  }
  const checked = checkBody(answer.body, schema);
  if (!checked.ok) {
    observeMlPrediction({ model, outcome: 'bad_response', durationSec });
    observeMlBadResponse({ model, reason: checked.reason });
    return { outcome: 'bad_response', reason: checked.reason, error: checked.error, durationSec };
  }
  const version = /** @type {{ modelVersion?: string }} */ (checked.data)?.modelVersion;
  observeMlPrediction({ model, version: version || 'active', outcome: 'ok', durationSec });
  return { outcome: 'ok', status: answer.status, data: checked.data, durationSec };
}
