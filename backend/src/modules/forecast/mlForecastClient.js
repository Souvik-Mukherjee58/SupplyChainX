// Purpose: HTTP call to the ML forecast endpoint with timeout, metrics and JSON decoding; no persistence.
// @ts-check
import { fetchWithTimeout } from '../../utils/httpFetch.js';
import { observeMlPrediction } from '../../observability/metrics.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').FetchFn} FetchFn */
/** @typedef {import('./service.js').ForecastProductDoc} ForecastProductDoc */
/** @typedef {import('../../integrations/mlContracts.js').MlForecastResponse} MlForecastPayload */

/**
 * @param {Response} response
 * @returns {Promise<MlForecastPayload>}
 */
async function readMlForecastJson(response) {
  return response.json();
}

/**
 * @param {{
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   product: ForecastProductDoc,
 *   horizonDays: number,
 *   history: Array<{ date: string, quantity: number }>,
 *   requestId: string | null | undefined
 * }} params
 * @returns {Promise<{ networkError?: unknown, httpStatus?: number, mlResult?: MlForecastPayload }>}
 */
export async function callForecastEndpoint({
  config,
  fetchImpl,
  product,
  horizonDays,
  history,
  requestId,
}) {
  const startNs = process.hrtime.bigint();
  /** @type {Response} */
  let response;
  try {
    response = await fetchWithTimeout(fetchImpl, `${config.ML_SERVICE_URL}/forecast`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Token': config.ML_INTERNAL_TOKEN,
      },
      body: JSON.stringify({ sku: product.sku, horizonDays, history }),
      timeoutMs: config.ML_TIMEOUT_MS || 5000,
      requestId: requestId ?? null,
    });
  } catch (err) {
    const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
    observeMlPrediction({ model: 'demand_forecast', outcome: 'error', durationSec });
    return { networkError: err };
  }

  const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
  if (!response.ok) {
    observeMlPrediction({
      model: 'demand_forecast',
      outcome: `http_${response.status}`,
      durationSec,
    });
    return { httpStatus: response.status };
  }

  const mlResult = await readMlForecastJson(response);
  observeMlPrediction({
    model: 'demand_forecast',
    version: mlResult.modelVersion || 'active',
    outcome: 'ok',
    durationSec,
  });
  return { mlResult };
}
