// Purpose: HTTP call to the ML forecast endpoint under one deadline, with metrics and contract checks (H4); no persistence.
// @ts-check
import { postMl } from '../../integrations/mlHttp.js';
import { mlForecastAnswerSchema } from '../../integrations/mlContracts.js';

/** @typedef {import('../../types/common.js').AppConfig} AppConfig */
/** @typedef {import('../../types/common.js').FetchFn} FetchFn */
/** @typedef {import('./service.js').ForecastProductDoc} ForecastProductDoc */
/** @typedef {import('../../integrations/mlContracts.js').MlForecastResponse} MlForecastPayload */

/**
 * @param {{
 *   config: AppConfig,
 *   fetchImpl: FetchFn,
 *   product: ForecastProductDoc,
 *   horizonDays: number,
 *   history: Array<{ date: string, quantity: number }>,
 *   requestId: string | null | undefined
 * }} params
 * @returns {Promise<{ networkError?: unknown, httpStatus?: number, badResponse?: string, mlResult?: MlForecastPayload }>}
 */
export async function callForecastEndpoint({
  config,
  fetchImpl,
  product,
  horizonDays,
  history,
  requestId,
}) {
  const result = await postMl({
    config,
    fetchImpl,
    path: '/forecast',
    // F8: the day the forecast is made for, as the reorder path sends it (R6): weeks without
    // sales up to today count as zeros, and the forecast is dated from today.
    payload: {
      sku: product.sku,
      horizonDays,
      history,
      asOf: new Date().toISOString().slice(0, 10),
    },
    model: 'demand_forecast',
    schema: mlForecastAnswerSchema,
    requestId: requestId ?? null,
  });
  if (result.outcome === 'unreachable') return { networkError: result.error };
  if (result.outcome === 'http_error') return { httpStatus: result.status };
  if (result.outcome === 'bad_response') return { badResponse: result.reason };
  return { mlResult: /** @type {MlForecastPayload} */ (result.data) };
}
