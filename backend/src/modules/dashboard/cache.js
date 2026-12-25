// Purpose: Best-effort Redis cache for dashboard summaries, dropped on every write (the fresh cache; ADR-052 adds the last-known summary in lastKnown.js); failures degrade to a fresh query, never an error.
// @ts-check

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').RedisClientLike} RedisClientLike */

const DASHBOARD_CACHE_TTL_SEC = 15;
/** The marker outlives any summary computation by far (a summary takes well under a second). */
const GENERATION_TTL_SEC = 300;

/**
 * @param {IdLike} orgId
 * @returns {string}
 */
function cacheKey(orgId) {
  return `scx:dash:${String(orgId)}`;
}

/**
 * The tenant's invalidation marker (F36), in its own key so it outlives the cached hash.
 * @param {IdLike} orgId
 */
function generationKey(orgId) {
  return `scx:dash-gen:${String(orgId)}`;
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
 * @param {{ orgId: IdLike, months: number, generation?: string | null }} params the generation
 *   read before the summary was computed (readDashboardGeneration)
 * @param {Record<string, unknown>} payload
 * @param {number} [ttlSec]
 */
export async function setCachedDashboardSummary(
  redisClient,
  { orgId, months, generation = null },
  payload,
  ttlSec = DASHBOARD_CACHE_TTL_SEC
) {
  if (!redisClient || !isRedisReady(redisClient)) return;
  try {
    // F36: a summary computed across an invalidation is stale; it is not written back.
    if ((await readDashboardGeneration(redisClient, orgId)) !== generation) return;
    const key = cacheKey(orgId);
    await redisClient.hset(key, String(months), JSON.stringify(payload));
    await redisClient.expire(key, ttlSec);
    // ADR-052: a write whose invalidation ran between the check above and this write-back has
    // already moved the marker (invalidation moves it before deleting), so take the entry back.
    if ((await readDashboardGeneration(redisClient, orgId)) !== generation) {
      await redisClient.del(key);
    }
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
    // F36: a summary being computed now must not be written back. The marker moves before the
    // entry is deleted, so a write-back that lands after the delete sees the new marker (ADR-052).
    await redisClient.hset(generationKey(orgId), 'v', `${Date.now()}:${Math.random()}`);
    await redisClient.expire(generationKey(orgId), GENERATION_TTL_SEC);
    await redisClient.del(cacheKey(orgId));
  } catch {
    // Non-fatal cache invalidation failure
  }
}

/**
 * The tenant's current invalidation marker, or null (F36). Read before computing a summary and
 * passed to setCachedDashboardSummary.
 * @param {RedisClientLike | null | undefined} redisClient
 * @param {IdLike} orgId
 * @returns {Promise<string | null>}
 */
export async function readDashboardGeneration(redisClient, orgId) {
  if (!redisClient || !isRedisReady(redisClient)) return null;
  try {
    return (await redisClient.hget(generationKey(orgId), 'v')) ?? null;
  } catch {
    return null;
  }
}
