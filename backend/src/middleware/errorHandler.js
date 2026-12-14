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
  return mapUploadOrParseError(err) ?? mapMongooseError(err);
}

/**
 * @param {LoggerLike | null | undefined} [logger]
 * @returns {(err: unknown, req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => unknown}
 */
export function createErrorHandler(logger) {
  return (err, req, res, _next) => {
    const mapped = mapKnownError(err);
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
