import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { AppError } from '../utils/envelope.js';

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

export const HttpIdempotencyRecord = mongoose.model(
  'HttpIdempotencyRecord',
  idempotencyRecordSchema
);

function stableStringify(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(stableStringify).join(',')}]`;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function hashRequest(req) {
  return crypto
    .createHash('sha256')
    .update(
      `${req.user.orgId}:${req.method}:${req.baseUrl}${req.path}:${stableStringify(req.body || {})}`
    )
    .digest('hex');
}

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

function attachResponsePersistence(res, recordId) {
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      HttpIdempotencyRecord.updateOne(
        { _id: recordId },
        { $set: { status: 'COMPLETED', statusCode: res.statusCode, responseBody: body } }
      ).catch(() => {});
    } else {
      HttpIdempotencyRecord.deleteOne({ _id: recordId }).catch(() => {});
    }
    return originalJson(body);
  };
  res.on('close', () => {
    if (!res.writableEnded) {
      HttpIdempotencyRecord.deleteOne({ _id: recordId, status: 'IN_PROGRESS' }).catch(() => {});
    }
  });
}

export function idempotencyKeyMiddleware() {
  return async (req, res, next) => {
    const rawKey = req.headers['idempotency-key'];
    if (rawKey === undefined) return next();

    const key = String(rawKey).trim();
    if (key.length < 4 || key.length > 128) {
      return next(
        new AppError(400, 'VALIDATION_ERROR', 'Idempotency-Key header must be 4..128 characters')
      );
    }

    const orgId = req.user.orgId;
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
      if (err?.code === 11000) {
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
