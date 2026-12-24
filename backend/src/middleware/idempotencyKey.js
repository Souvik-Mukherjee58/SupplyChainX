// Purpose: Replays stored responses for repeated Idempotency-Key requests so client retries cannot double-write; keys are per user and org, and a key left IN_PROGRESS by a crashed request can be taken over once its lease ends (H2).
// @ts-check
import { AppError } from '../utils/envelope.js';
import { DEFAULT_LEASE_MS, idempotencyStore } from './idempotencyStore.js';

/** @typedef {import('../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../types/common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('../types/common.js').ExpressNextFunction} ExpressNextFunction */
/** @typedef {import('./idempotencyStore.js').IdempotencyDoc} IdempotencyDoc */
/** @typedef {import('./idempotencyStore.js').Lease} Lease */

/** @param {Date | null | undefined} leaseExpiresAt */
const secondsLeft = (leaseExpiresAt) =>
  Math.max(1, Math.ceil(((leaseExpiresAt?.getTime() ?? Date.now()) - Date.now()) / 1000));

/**
 * @param {ExpressResponse} res
 * @param {Date | null | undefined} leaseExpiresAt
 */
function inProgress(res, leaseExpiresAt) {
  res.setHeader('Retry-After', String(secondsLeft(leaseExpiresAt)));
  return new AppError(
    409,
    'IDEMPOTENCY_IN_PROGRESS',
    'A request with this Idempotency-Key is currently in progress'
  );
}

/**
 * The response is sent only after the record is settled, so a client that retries the moment it
 * sees a 2xx is replayed instead of told the request is still in progress. Settling is fenced by
 * the lease: if the key was taken over meanwhile, this request's result is not stored. If storing
 * fails the record stays IN_PROGRESS until its lease ends, and a retry then takes it over.
 * @param {ExpressResponse} res
 * @param {Lease} lease
 */
function attachResponsePersistence(res, lease) {
  const originalJson = res.json.bind(res);
  /** @param {unknown} body */
  res.json = (body) => {
    const settle =
      res.statusCode >= 200 && res.statusCode < 300
        ? idempotencyStore.complete({ ...lease, statusCode: res.statusCode, body })
        : idempotencyStore.release(lease);
    Promise.resolve(settle)
      .catch(() => {})
      .finally(() => originalJson(body));
    return res;
  };
  res.on('close', () => {
    if (!res.writableEnded) idempotencyStore.release(lease).catch(() => {});
  });
}

/**
 * @param {string | string[] | undefined} rawKey
 * @returns {string | null}
 */
function parseIdempotencyKeyHeader(rawKey) {
  if (rawKey === undefined) return null;
  const key = String(rawKey).trim();
  if (key.length < 4 || key.length > 128) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Idempotency-Key header must be 4..128 characters');
  }
  return key;
}

/**
 * An existing record for the key: a different request is a 422; a completed one is replayed;
 * an IN_PROGRESS one is a 409 while its lease lasts, and taken over after (one winner).
 * @param {{ existing: IdempotencyDoc, requestHash: string, leaseMs: number, res: ExpressResponse }} params
 * @returns {Promise<{ lease: Lease } | { error: AppError } | { replayed: true }>}
 */
async function resolveExisting({ existing, requestHash, leaseMs, res }) {
  if (existing.requestHash !== requestHash) {
    return {
      error: new AppError(
        422,
        'IDEMPOTENCY_KEY_CONFLICT',
        'Idempotency-Key was already used with a different request payload'
      ),
    };
  }
  if (existing.status === 'COMPLETED') {
    res.setHeader('X-Idempotency-Replayed', 'true');
    res.status(existing.statusCode).json(existing.responseBody);
    return { replayed: true };
  }
  const leaseEnd = idempotencyStore.leaseEnd(existing, leaseMs);
  const lease =
    leaseEnd.getTime() <= Date.now()
      ? await idempotencyStore.takeOver({ existing, leaseMs })
      : null;
  return lease ? { lease } : { error: inProgress(res, leaseEnd) };
}

/**
 * Who and what the key is for: the caller's org and user, the method and the full path.
 * @param {AuthenticatedRequest} req
 * @param {string} key
 */
function scopeOf(req, key) {
  const orgId = req.user?.orgId ?? '';
  const method = req.method.toUpperCase();
  const path = `${req.baseUrl || ''}${req.path}`;
  return { orgId, userId: req.user?.userId ?? '', key, method, path };
}

/**
 * Take the key for this request (new, or taken over after its lease), or answer it from the
 * record: a replay, a 409 or a 422.
 * @param {{ req: AuthenticatedRequest, res: ExpressResponse, key: string, leaseMs: number }} params
 * @returns {Promise<{ lease: Lease } | { error: AppError } | { replayed: true }>}
 */
async function claimKey({ req, res, key, leaseMs }) {
  const scope = scopeOf(req, key);
  const requestHash = idempotencyStore.hashRequest({ ...scope, body: req.body });
  const existing = await idempotencyStore.find(scope);
  if (existing) return resolveExisting({ existing, requestHash, leaseMs, res });
  try {
    return { lease: await idempotencyStore.begin({ scope, requestHash, leaseMs }) };
  } catch (err) {
    // Another request took the key between the read and the insert.
    if (/** @type {{ code?: number }} */ (err)?.code === 11000) {
      return { error: inProgress(res, null) };
    }
    throw err;
  }
}

/**
 * @param {{ leaseMs?: number }} [options]
 * @returns {(req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => Promise<unknown>}
 */
export function idempotencyKeyMiddleware({ leaseMs = DEFAULT_LEASE_MS } = {}) {
  return async (req, res, next) => {
    try {
      const key = parseIdempotencyKeyHeader(req.headers['idempotency-key']);
      if (key === null) return next();
      const outcome = await claimKey({ req, res, key, leaseMs });
      if ('replayed' in outcome) return undefined;
      if ('error' in outcome) return next(outcome.error);
      attachResponsePersistence(res, outcome.lease);
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
