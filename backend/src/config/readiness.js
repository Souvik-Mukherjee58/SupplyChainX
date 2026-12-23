// Purpose: Builds the /ready check. MongoDB and Redis are required: if either is down the API cannot serve, so /ready fails. The ML service is a reported dependency: forecasts and anomaly checks fall back or retry without it, so its outage marks the API "degraded" instead of taking it out of rotation (F10).
// @ts-check
import { checkMlReady } from '../utils/httpFetch.js';
import { checkDbReady } from './db.js';
import { checkRedisReady } from './redis.js';

/**
 * @param {{
 *   redisClient: Parameters<typeof checkRedisReady>[0],
 *   mlServiceUrl: string,
 *   fetchImpl?: typeof globalThis.fetch,
 *   checkDb?: () => Promise<Record<string, unknown>>,
 * }} deps
 * @returns {() => Promise<Record<string, unknown>>} throws when a required dependency is down
 */
export function createReadinessCheck({
  redisClient,
  mlServiceUrl,
  fetchImpl = globalThis.fetch,
  checkDb = () => checkDbReady(),
}) {
  return async () => {
    // Required: a failure here rejects, and /ready answers 503.
    const db = await checkDb();
    const redis = await checkRedisReady(redisClient);
    // Reported only: an ML outage is a status, not a readiness failure.
    const ml = await checkMlReady(mlServiceUrl, fetchImpl, 1500).then(
      () => 'up',
      () => 'down'
    );
    return { ...db, redis, ml };
  };
}
