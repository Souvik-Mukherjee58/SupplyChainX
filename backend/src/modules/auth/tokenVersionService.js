// Purpose: The per-request access-token check (G3): the user's current token version and active flag, from a short-lived in-process cache backed by MongoDB, invalidated as soon as either changes.
// @ts-check
import { authRepository } from './repository.js';

/** @typedef {import('../../types/common.js').IdLike} IdLike */
/** @typedef {{ tokenVersion: number, isActive: boolean }} TokenState */

/**
 * How long another replica may serve a cached state after a change it did not hear about (the
 * pub/sub invalidation normally arrives first). ADR-042.
 */
const TOKEN_STATE_TTL_MS = 5000;
const MAX_ENTRIES = 50_000;

/** @type {Map<string, { state: TokenState | null, expiresAt: number }>} */
const cache = new Map();
/**
 * Invalidations per user (F36): a read caches its result only if no invalidation happened while
 * it was in flight, so a revoked token's old state cannot be put back in the cache.
 * @type {Map<string, number>}
 */
const generations = new Map();
const stats = { hits: 0, misses: 0 };

/**
 * The user's token state, cached for TOKEN_STATE_TTL_MS. null when the user does not exist.
 * Throws when the database cannot be read and nothing fresh is cached.
 * @param {{ userId: IdLike, orgId: IdLike }} params
 * @returns {Promise<TokenState | null>}
 */
export async function getTokenState({ userId, orgId }) {
  const key = String(userId);
  const now = Date.now();
  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) {
    stats.hits += 1;
    return cached.state;
  }
  stats.misses += 1;
  const generation = generations.get(key) ?? 0;
  const state = await authRepository.findTokenState({ userId, orgId });
  if ((generations.get(key) ?? 0) !== generation) return state;
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(key, { state, expiresAt: now + TOKEN_STATE_TTL_MS });
  return state;
}

/**
 * Forget one user's cached state: called after their version or status changes, on this replica
 * directly and on others through pub/sub.
 * @param {IdLike} userId
 */
export function invalidateTokenState(userId) {
  const key = String(userId);
  cache.delete(key);
  if (generations.size >= MAX_ENTRIES) generations.clear();
  generations.set(key, (generations.get(key) ?? 0) + 1);
}

/** Empty the cache (tests). */
export function clearTokenStateCache() {
  cache.clear();
  generations.clear();
}

/** Cache hit and miss counts since start (tests and measurement). */
export function tokenStateCacheStats() {
  return { ...stats, size: cache.size };
}
