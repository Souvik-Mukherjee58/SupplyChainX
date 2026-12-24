// Purpose: Last-resort error boundary: maps every thrown error to the catalogued envelope and hides internals in 5xx.
// @ts-check
import { ZodError } from 'zod';
import { AppError, sendError } from '../utils/envelope.js';

/** @typedef {import('../types/common.js').LoggerLike} LoggerLike */
/** @typedef {import('../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../types/common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('../types/common.js').ExpressNextFunction} ExpressNextFunction */

/**
 * @typedef {object} MappedHttpError
 * @property {number} status
 * @property {string} code
 * @property {string} message
 * @property {unknown} details
 */

/**
 * @param {object} obj
 * @param {string} key
 * @returns {string}
 */
function readStrProp(obj, key) {
  const val = Reflect.get(obj, key);
  return typeof val === 'string' ? val : '';
}

/**
 * @param {object} obj
 * @param {string} key
 * @returns {number | undefined}
 */
function readNumProp(obj, key) {
  const val = Reflect.get(obj, key);
  return typeof val === 'number' ? val : undefined;
}

/**
 * @param {unknown} err
 * @returns {MappedHttpError | null}
 */
function mapUploadOrParseError(err) {
  if (!err || typeof err !== 'object') return null;
  if (readStrProp(err, 'name') === 'MulterError') {
    const isTooLarge = readStrProp(err, 'code') === 'LIMIT_FILE_SIZE';
    return {
      status: isTooLarge ? 413 : 400,
      code: isTooLarge ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR',
      message: readStrProp(err, 'message') || 'Upload failed',
      details: null,
    };
  }
  if (readStrProp(err, 'type') === 'entity.parse.failed' || err instanceof SyntaxError) {
    return {
      status: 400,
      code: 'INVALID_JSON',
      message: 'Malformed JSON request body',
      details: null,
    };
  }
  return null;
}

/**
 * @param {object} err
 * @returns {MappedHttpError | null}
 */
function mapMongooseError(err) {
  const name = readStrProp(err, 'name');
  if (name === 'ValidationError') {
    return {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: readStrProp(err, 'message') || 'Validation failed',
      details: null,
    };
  }
  if (name === 'CastError') {
    return {
      status: 400,
      code: 'INVALID_ID',
      message: 'Invalid resource identifier',
      details: null,
    };
  }
  if (readNumProp(err, 'code') === 11000) {
    return { status: 409, code: 'CONFLICT', message: 'Resource already exists', details: null };
  }
  return null;
}

/** Server codes MongoDB returns while a replica set elects a new primary or a node shuts down. */
const FAILOVER_CODES = new Set([6, 7, 89, 91, 189, 9001, 10107, 11600, 11602, 13435, 13436]);
const NETWORK_ERROR_NAMES = new Set([
  'MongoNetworkError',
  'MongoNetworkTimeoutError',
  'MongoServerSelectionError',
  // H6: a transaction or command that ran out of its time budget (e.g. during an election).
  'MongoOperationTimeoutError',
]);

/**
 * True for a database error that a retry can fix: a failover, a dropped connection, or one the
 * driver itself labels retryable. These become 503 with Retry-After, not an opaque 500.
 * @param {object} err
 */
function isTransientDbError(err) {
  if (NETWORK_ERROR_NAMES.has(readStrProp(err, 'name') ?? '')) return true;
  const code = readNumProp(err, 'code');
  if (code !== undefined && FAILOVER_CODES.has(code)) return true;
  const hasLabel = Reflect.get(err, 'hasErrorLabel');
  return (
    typeof hasLabel === 'function' &&
    ['RetryableWriteError', 'TransientTransactionError'].some((label) =>
      Boolean(hasLabel.call(err, label))
    )
  );
}

/**
 * @param {unknown} err
 * @returns {MappedHttpError | null}
 */
function mapKnownError(err) {
  if (err instanceof AppError) {
    return { status: err.statusCode, code: err.code, message: err.message, details: err.details };
  }
  if (err instanceof ZodError) {
    return {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Validation failed',
      details: err.issues,
    };
  }
  if (!err || typeof err !== 'object') return null;
  if (isTransientDbError(err)) {
    return {
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: 'The database is briefly unavailable; retry shortly',
      details: null,
    };
  }
  return mapUploadOrParseError(err) ?? mapMongooseError(err);
}

/**
 * @param {LoggerLike | null | undefined} [logger]
 * @returns {(err: unknown, req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => unknown}
 */
export function createErrorHandler(logger) {
  return (err, req, res, _next) => {
    const mapped = mapKnownError(err);
    if (mapped?.status === 503) res.setHeader('Retry-After', '1');
    if (mapped) {
      return sendError(
        res,
        { code: mapped.code, message: mapped.message, details: mapped.details },
        {},
        mapped.status
      );
    }

    logger?.error({ err, requestId: req.id }, 'Unhandled server error');
    return sendError(
      res,
      { code: 'INTERNAL_ERROR', message: 'Internal server error', details: null },
      {},
      500
    );
  };
}
