// Purpose: Replays stored responses for repeated Idempotency-Key requests so client retries cannot double-write.
// @ts-check
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { AppError } from '../utils/envelope.js';

/** @typedef {import('../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../types/common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('../types/common.js').ExpressNextFunction} ExpressNextFunction */

/**
 * @typedef {object} IdempotencyDoc
 * @property {string} requestHash
 * @property {string} status
 * @property {number} statusCode
 * @property {unknown} [responseBody]
 */

const idempotencyRecordSchema = new mongoose.Schema(
  {
    orgId: { type: mongoose.Schema.Types.ObjectId, required: true },
    key: { type: String, required: true },
    method: { type: String, required: true },
    path: { type: String, required: true },
    requestHash: { type: String, required: true },
    status: { type: String, enum: ['IN_PROGRESS', 'COMPLETED'], default: 'IN_PROGRESS' },
    statusCode: { type: Number, default: 200 },
    responseBody: { type: mongoose.Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 24 * 3600 * 1000) },
  },
  { timestamps: true }
);

idempotencyRecordSchema.index({ orgId: 1, key: 1, method: 1, path: 1 }, { unique: true });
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

/**
 * @param {AuthenticatedRequest} req
 * @returns {string}
 */
function hashRequest(req) {
  const orgId = req.user?.orgId ?? '';
  return crypto
    .createHash('sha256')
    .update(`${orgId}:${req.method}:${req.baseUrl}${req.path}:${stableStringify(req.body || {})}`)
    .digest('hex');
}

/**
 * @param {IdempotencyDoc} existing
 * @param {string} requestHash
 * @param {ExpressResponse} res
 * @param {ExpressNextFunction} next
 */
function resolveExistingRecord(existing, requestHash, res, next) {
  if (existing.requestHash !== requestHash) {
    return next(
      new AppError(
        422,
        'IDEMPOTENCY_KEY_CONFLICT',
        'Idempotency-Key was already used with a different request payload'
      )
    );
  }
  if (existing.status === 'IN_PROGRESS') {
    return next(
      new AppError(
        409,
        'IDEMPOTENCY_IN_PROGRESS',
        'A request with this Idempotency-Key is currently in progress'
      )
    );
  }
  res.setHeader('X-Idempotency-Replayed', 'true');
  return res.status(existing.statusCode).json(existing.responseBody);
}

/**
 * @param {ExpressResponse} res
 * @param {import('mongoose').Types.ObjectId} recordId
 */
function attachResponsePersistence(res, recordId) {
  const originalJson = res.json.bind(res);
  /**
   * The response is sent only after the record is settled, so a client that retries the moment
   * it sees a 2xx is replayed instead of told the request is still in progress. If storing the
   * completed record fails it stays IN_PROGRESS: a retry then gets 409 rather than running twice.
   * @param {unknown} body
   */
  res.json = (body) => {
    const settle =
      res.statusCode >= 200 && res.statusCode < 300
        ? HttpIdempotencyRecord.updateOne(
            { _id: recordId },
            { $set: { status: 'COMPLETED', statusCode: res.statusCode, responseBody: body } }
          )
        : HttpIdempotencyRecord.deleteOne({ _id: recordId });
    Promise.resolve(settle)
      .catch(() => {})
      .finally(() => originalJson(body));
    return res;
  };
  res.on('close', () => {
    if (!res.writableEnded) {
      HttpIdempotencyRecord.deleteOne({ _id: recordId, status: 'IN_PROGRESS' }).catch(() => {});
    }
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
 * @returns {(req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => Promise<unknown>}
 */
export function idempotencyKeyMiddleware() {
  return async (req, res, next) => {
    /** @type {string | null} */
    let key;
    try {
      key = parseIdempotencyKeyHeader(req.headers['idempotency-key']);
    } catch (err) {
      return next(err);
    }
    if (key === null) return next();

    const orgId = req.user?.orgId ?? '';
    const method = req.method.toUpperCase();
    const path = `${req.baseUrl || ''}${req.path}`;
    const requestHash = hashRequest(req);

    try {
      const existing = await HttpIdempotencyRecord.findOne({ orgId, key, method, path }).lean();
      if (existing) {
        return resolveExistingRecord(existing, requestHash, res, next);
      }

      const record = await HttpIdempotencyRecord.create({
        orgId,
        key,
        method,
        path,
        requestHash,
        status: 'IN_PROGRESS',
      });
      attachResponsePersistence(res, record._id);
      return next();
    } catch (err) {
      const mongoErr = /** @type {{ code?: number }} */ (err);
      if (mongoErr?.code === 11000) {
        return next(
          new AppError(
            409,
            'IDEMPOTENCY_IN_PROGRESS',
            'Duplicate concurrent request with same Idempotency-Key'
          )
        );
      }
      return next(err);
    }
  };
}
