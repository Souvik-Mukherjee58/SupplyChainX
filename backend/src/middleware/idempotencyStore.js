// Purpose: Storage for Idempotency-Key records (H2): per user and org, with a lease on IN_PROGRESS so a key left by a crashed request can be taken over, and fenced writes so the crashed request cannot overwrite it later.
// @ts-check
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { AppError } from '../utils/errors.js';

/** @typedef {import('../types/common.js').IdLike} IdLike */
/** @typedef {import('../types/common.js').MongoSession} MongoSession */
/** @typedef {{ orgId: IdLike, userId: IdLike, key: string, method: string, path: string }} KeyScope */
/** @typedef {{ recordId: import('mongoose').Types.ObjectId, leaseToken: string }} Lease */
/**
 * @typedef {object} IdempotencyDoc
 * @property {import('mongoose').Types.ObjectId} _id
 * @property {import('mongoose').Types.ObjectId | null} [userId] absent on records from before keys were per user
 * @property {string} requestHash
 * @property {'IN_PROGRESS' | 'COMPLETED'} status
 * @property {number} statusCode
 * @property {unknown} [responseBody]
 * @property {string | null} [leaseToken]
 * @property {Date | null} [leaseExpiresAt]
 * @property {Date} createdAt
 */

/**
 * How long a request may hold its key before a retry can take it over: four times the server's
 * 30 s request timeout, well above the longest normal request (ADR-045).
 */
export const DEFAULT_LEASE_MS = 120_000;
const RECORD_TTL_MS = 24 * 3600 * 1000;
const LEGACY_INDEX = 'orgId_1_key_1_method_1_path_1';

const idempotencyRecordSchema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, required: true },
    // Absent only on records written before keys were per user (they expire within 24 h).
    userId: { type: mongoose.Schema.Types.ObjectId },
    key: { type: String, required: true },
    method: { type: String, required: true },
    path: { type: String, required: true },
    requestHash: { type: String, required: true },
    status: { type: String, enum: ['IN_PROGRESS', 'COMPLETED'], default: 'IN_PROGRESS' },
    statusCode: { type: Number, default: 200 },
    responseBody: { type: mongoose.Schema.Types.Mixed, default: null },
    leaseToken: { type: String, default: null },
    leaseExpiresAt: { type: Date, default: null },
    expiresAt: { type: Date, default: () => new Date(Date.now() + RECORD_TTL_MS) },
  },
  { timestamps: true }
);

idempotencyRecordSchema.index(
  { orgId: 1, userId: 1, key: 1, method: 1, path: 1 },
  { unique: true }
);
idempotencyRecordSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const HttpIdempotencyRecord = mongoose.model('HttpIdempotencyRecord', idempotencyRecordSchema);

/**
 * @param {unknown} obj
 * @returns {string}
 */
function stableStringify(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(stableStringify).join(',')}]`;
  const entries = Object.entries(obj).sort(([a], [b]) => a.localeCompare(b));
  const pairs = entries.map(([k, v]) => JSON.stringify(k) + ':' + stableStringify(v));
  return `{${pairs.join(',')}}`;
}

/** @param {number} leaseMs */
const newLease = (leaseMs) => ({
  leaseToken: crypto.randomUUID(),
  leaseExpiresAt: new Date(Date.now() + leaseMs),
});

/** @param {IdLike} id */
const oid = (id) => new mongoose.Types.ObjectId(String(id));

export const idempotencyStore = {
  /**
   * SHA-256 of org, method, path and the body with keys in a stable order: a reused key must
   * carry the same request. Unchanged from before H2, so older records still compare equal.
   * @param {{ orgId: IdLike, method: string, path: string, body: unknown }} params
   */
  hashRequest({ orgId, method, path, body }) {
    return crypto
      .createHash('sha256')
      .update(`${String(orgId)}:${method}:${path}:${stableStringify(body || {})}`)
      .digest('hex');
  },

  /**
   * The record for this user's key, or a record written before keys were per user.
   * @param {KeyScope} scope
   * @returns {Promise<IdempotencyDoc | null>}
   */
  async find({ orgId, userId, key, method, path }) {
    const docs = await HttpIdempotencyRecord.find({
      orgId: oid(orgId),
      key,
      method,
      path,
      $or: [{ userId: oid(userId) }, { userId: { $exists: false } }],
    })
      .limit(2)
      .lean();
    const own = docs.find((d) => d.userId && String(d.userId) === String(userId));
    return /** @type {IdempotencyDoc | null} */ (own ?? docs[0] ?? null);
  },

  /**
   * Take a key for a new request: IN_PROGRESS with a lease. Throws E11000 if it is taken.
   * @param {{ scope: KeyScope, requestHash: string, leaseMs?: number }} params
   * @returns {Promise<Lease>}
   */
  async begin({ scope, requestHash, leaseMs = DEFAULT_LEASE_MS }) {
    const lease = newLease(leaseMs);
    const doc = await HttpIdempotencyRecord.create({
      ...scope,
      orgId: oid(scope.orgId),
      userId: oid(scope.userId),
      requestHash,
      status: 'IN_PROGRESS',
      ...lease,
    });
    return { recordId: doc._id, leaseToken: lease.leaseToken };
  },

  /**
   * When the lease ends: `leaseExpiresAt`, or for a record from before leases, creation + lease.
   * @param {IdempotencyDoc} existing
   * @param {number} leaseMs
   */
  leaseEnd(existing, leaseMs) {
    return existing.leaseExpiresAt ?? new Date(new Date(existing.createdAt).getTime() + leaseMs);
  },

  /**
   * When an IN_PROGRESS record's lease has ended, take it over with a new lease. Compare-and-swap
   * on the old lease token: of concurrent takeovers exactly one gets a lease, the others null.
   * @param {{ existing: IdempotencyDoc, leaseMs?: number }} params
   * @returns {Promise<Lease | null>}
   */
  async takeOver({ existing, leaseMs = DEFAULT_LEASE_MS }) {
    const lease = newLease(leaseMs);
    const taken = await HttpIdempotencyRecord.findOneAndUpdate(
      {
        _id: existing._id,
        status: 'IN_PROGRESS',
        leaseToken: existing.leaseToken ?? null,
        $or: [
          { leaseExpiresAt: { $lte: new Date() } },
          // A record from before leases: its lease runs from when it was created.
          { leaseExpiresAt: null, createdAt: { $lte: new Date(Date.now() - leaseMs) } },
        ],
      },
      { $set: lease },
      { returnDocument: 'after' }
    ).lean();
    return taken ? { recordId: taken._id, leaseToken: lease.leaseToken } : null;
  },

  /**
   * Complete the key inside the business transaction (J1), so "work done" and "key completed"
   * commit or abort together. Fenced by the lease token: if a retry took the key over after this
   * request's lease ended, nothing matches and the throw aborts this request's transaction, so
   * its business write cannot commit as well as the retry's.
   * @param {Lease & { statusCode: number, body: unknown, session: MongoSession }} params
   */
  async completeInSession({ recordId, leaseToken, statusCode, body, session }) {
    const res = await HttpIdempotencyRecord.updateOne(
      { _id: recordId, leaseToken, status: 'IN_PROGRESS' },
      { $set: { status: 'COMPLETED', statusCode, responseBody: body, leaseExpiresAt: null } },
      { session }
    );
    if (res.matchedCount !== 1) {
      throw new AppError(
        409,
        'IDEMPOTENCY_IN_PROGRESS',
        'This Idempotency-Key was taken over by a retry; this request was rolled back'
      );
    }
  },

  /**
   * Store the response, only while this request still holds the lease (handlers that do not run
   * a transaction).
   * @param {Lease & { statusCode: number, body: unknown }} params
   * @returns {Promise<boolean>} false when the key was taken over meanwhile
   */
  async complete({ recordId, leaseToken, statusCode, body }) {
    const res = await HttpIdempotencyRecord.updateOne(
      { _id: recordId, leaseToken, status: 'IN_PROGRESS' },
      { $set: { status: 'COMPLETED', statusCode, responseBody: body, leaseExpiresAt: null } }
    );
    return res.modifiedCount === 1;
  },

  /**
   * Free the key (the request failed or the client went away), only while holding the lease.
   * @param {Lease} lease
   * @returns {Promise<boolean>}
   */
  async release({ recordId, leaseToken }) {
    const res = await HttpIdempotencyRecord.deleteOne({
      _id: recordId,
      leaseToken,
      status: 'IN_PROGRESS',
    });
    return res.deletedCount === 1;
  },

  /** Build the indexes the schema declares. */
  async ensureIndexes() {
    await HttpIdempotencyRecord.createIndexes();
  },

  /**
   * Migration (H2): drop the unique index from before keys were per user; it would still stop two
   * users of an org from using the same key. Safe to run on every start and from several
   * instances at once.
   */
  async dropLegacyIndex() {
    try {
      await HttpIdempotencyRecord.collection.dropIndex(LEGACY_INDEX);
    } catch (err) {
      const code = /** @type {{ code?: number, codeName?: string }} */ (err);
      if (code.code !== 27 && code.codeName !== 'IndexNotFound' && code.code !== 26) throw err;
    }
  },
};
