// Purpose: The last-known dashboard summary and its recompute lock (overnight-6 P1, ADR-052): served under steady writes while it is younger than the staleness bound, replaced only by a summary that started later, and recomputed by one caller at a time per org and window across replicas.
// @ts-check
import { randomUUID } from 'node:crypto';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {import('../../types/common.js').RedisClientLike} RedisClientLike */

/** Far beyond the staleness bound: an older entry is never served, it only waits to expire. */
const LAST_KNOWN_TTL_MS = 60_000;
/** Longer than a summary takes under load, short enough that a crashed holder blocks nobody long. */
const RECOMPUTE_LOCK_MS = 3_000;

/**
 * Store the entry unless the stored one started at the same time or later (a stale write-back
 * never replaces a newer summary). KEYS[1]: hash; ARGV: field, startedAt, entry JSON, TTL ms.
 */
const STORE_IF_NEWER = `
local at = redis.call('HGET', KEYS[1], ARGV[1] .. ':at')
if at and tonumber(at) >= tonumber(ARGV[2]) then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[3], ARGV[1] .. ':at', ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return 1`;

/** Release the lock only if this caller still holds it. KEYS[1]: lock; ARGV[1]: token. */
const RELEASE_IF_OWNER = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

/** @param {IdLike} orgId */
const lastKnownKey = (orgId) => `scx:dash-last:${String(orgId)}`;

/** @param {IdLike} orgId @param {number} months */
const lockKey = (orgId, months) => `scx:dash-lock:${String(orgId)}:${months}`;

/** @param {RedisClientLike | null | undefined} redisClient */
const isReady = (redisClient) => Boolean(redisClient && redisClient.status === 'ready');

/**
 * The last summary computed for this org and window, with the time its computation started.
 * null when there is none, Redis is unavailable, or the entry cannot be read.
 * @param {RedisClientLike | null | undefined} redisClient
 * @param {{ orgId: IdLike, months: number }} params
 * @returns {Promise<{ startedAt: number, summary: Record<string, unknown> } | null>}
 */
export async function readLastKnownSummary(redisClient, { orgId, months }) {
  if (!redisClient || !isReady(redisClient)) return null;
  try {
    const raw = await redisClient.hget(lastKnownKey(orgId), String(months));
    const entry = raw ? JSON.parse(raw) : null;
    return typeof entry?.startedAt === 'number' && entry.summary ? entry : null;
  } catch {
    return null;
  }
}

/**
 * Keep a computed summary as the last known one, unless a summary that started later is stored.
 * @param {RedisClientLike | null | undefined} redisClient
 * @param {{ orgId: IdLike, months: number, startedAt: number }} params
 * @param {Record<string, unknown>} summary
 * @returns {Promise<boolean>} whether it was stored
 */
export async function storeLastKnownSummary(redisClient, { orgId, months, startedAt }, summary) {
  if (!redisClient || !isReady(redisClient)) return false;
  try {
    const entry = JSON.stringify({ startedAt, summary });
    const field = String(months);
    const stored = await redisClient.call(
      'EVAL',
      STORE_IF_NEWER,
      1,
      lastKnownKey(orgId),
      field,
      startedAt,
      entry,
      LAST_KNOWN_TTL_MS
    );
    return stored === 1;
  } catch {
    return false;
  }
}

/**
 * Try to become the one caller recomputing this org and window.
 * @param {RedisClientLike | null | undefined} redisClient
 * @param {{ orgId: IdLike, months: number }} params
 * @returns {Promise<{ state: 'acquired', token: string } | { state: 'held' } | { state: 'unavailable' }>}
 */
export async function acquireRecomputeLock(redisClient, { orgId, months }) {
  if (!redisClient || !isReady(redisClient)) return { state: 'unavailable' };
  try {
    const token = randomUUID();
    const res = await redisClient.call(
      'SET',
      lockKey(orgId, months),
      token,
      'NX',
      'PX',
      RECOMPUTE_LOCK_MS
    );
    return res === 'OK' ? { state: 'acquired', token } : { state: 'held' };
  } catch {
    return { state: 'unavailable' };
  }
}

/**
 * @param {RedisClientLike | null | undefined} redisClient
 * @param {{ orgId: IdLike, months: number, token: string }} params
 */
export async function releaseRecomputeLock(redisClient, { orgId, months, token }) {
  if (!redisClient || !isReady(redisClient)) return;
  try {
    await redisClient.call('EVAL', RELEASE_IF_OWNER, 1, lockKey(orgId, months), token);
  } catch {
    // The lock expires on its own after RECOMPUTE_LOCK_MS.
  }
}
