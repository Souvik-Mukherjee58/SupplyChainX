// @ts-check

const DASHBOARD_CACHE_TTL_SEC = 15;

function cacheKey(orgId) {
  return `scx:dash:${orgId}`;
}

function isRedisReady(redisClient) {
  return Boolean(redisClient && redisClient.status === 'ready');
}

/**
 * Read cached dashboard summary for a tenant + months window from Redis Hash.
 * Fails open to null when Redis is absent or throws.
 * @param {any} redisClient
 * @param {{ orgId: string, months: number }} params
 */
export async function getCachedDashboardSummary(redisClient, { orgId, months }) {
  if (!isRedisReady(redisClient)) return null;
  try {
    const raw = await redisClient.hget(cacheKey(orgId), String(months));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * Store computed dashboard summary in tenant-scoped Redis Hash with short TTL.
 * @param {any} redisClient
 * @param {{ orgId: string, months: number }} params
 * @param {any} payload
 * @param {number} [ttlSec]
 */
export async function setCachedDashboardSummary(
  redisClient,
  { orgId, months },
  payload,
  ttlSec = DASHBOARD_CACHE_TTL_SEC
) {
  if (!isRedisReady(redisClient)) return;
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
 * @param {any} redisClient
 * @param {string} orgId
 */
export async function invalidateDashboardCache(redisClient, orgId) {
  if (!isRedisReady(redisClient) || !orgId) return;
  try {
    await redisClient.del(cacheKey(orgId));
  } catch {
    // Non-fatal cache invalidation failure
  }
}
