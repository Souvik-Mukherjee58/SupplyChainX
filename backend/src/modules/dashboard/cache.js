// Purpose: Best-effort Redis cache for dashboard summaries; failures degrade to a fresh query, never an error.
// @ts-check

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').RedisClientLike} RedisClientLike */

const DASHBOARD_CACHE_TTL_SEC = 15;

/**
 * @param {IdLike} orgId
 * @returns {string}
 */
function cacheKey(orgId) {
  return `scx:dash:${String(orgId)}`;
}

/**
 * @param {RedisClientLike | null | undefined} redisClient
 * @returns {boolean}
 */
function isRedisReady(redisClient) {
  return Boolean(redisClient && redisClient.status === 'ready');
}

/**
 * Read cached dashboard summary for a tenant + months window from Redis Hash.
 * Fails open to null when Redis is absent or throws.
 * @param {RedisClientLike | null | undefined} redisClient
 * @param {{ orgId: IdLike, months: number }} params
 */
export async function getCachedDashboardSummary(redisClient, { orgId, months }) {
  if (!redisClient || !isRedisReady(redisClient)) return null;
  try {
    const raw = await redisClient.hget(cacheKey(orgId), String(months));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * Store computed dashboard summary in tenant-scoped Redis Hash with short TTL.
 * @param {RedisClientLike | null | undefined} redisClient
 * @param {{ orgId: IdLike, months: number }} params
 * @param {Record<string, unknown>} payload
 * @param {number} [ttlSec]
 */
export async function setCachedDashboardSummary(
  redisClient,
  { orgId, months },
  payload,
  ttlSec = DASHBOARD_CACHE_TTL_SEC
) {
  if (!redisClient || !isRedisReady(redisClient)) return;
  try {
    const key = cacheKey(orgId);
    await redisClient.hset(key, String(months), JSON.stringify(payload));
    await redisClient.expire(key, ttlSec);
  } catch {
    // Non-fatal cache write failure
  }
}

/**
 * Invalidate all cached dashboard windows for a single tenant on data mutation.
 * @param {RedisClientLike | null | undefined} redisClient
 * @param {IdLike | null | undefined} orgId
 */
export async function invalidateDashboardCache(redisClient, orgId) {
  if (!redisClient || !isRedisReady(redisClient) || !orgId) return;
  try {
    await redisClient.del(cacheKey(orgId));
  } catch {
    // Non-fatal cache invalidation failure
  }
}
