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
 * @param {unknown} err
 * @returns {MappedHttpError | null}
 */
function mapUploadOrParseError(err) {
  if (!err || typeof err !== 'object') return null;
  const e = /** @type {{ name?: string, code?: string, message?: string, type?: string }} */ (err);
  if (e.name === 'MulterError') {
    const isTooLarge = e.code === 'LIMIT_FILE_SIZE';
    return {
      status: isTooLarge ? 413 : 400,
      code: isTooLarge ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR',
      message: e.message || 'Upload failed',
      details: null,
    };
  }
  if (e.type === 'entity.parse.failed' || err instanceof SyntaxError) {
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
 * @param {unknown} err
 * @returns {MappedHttpError | null}
 */
function mapKnownError(err) {
  if (err instanceof AppError) {
    return { status: err.statusCode, code: err.code, message: err.message, details: err.details };
  }
  const uploadOrParse = mapUploadOrParseError(err);
  if (uploadOrParse) return uploadOrParse;
  if (err instanceof ZodError) {
    return {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Validation failed',
      details: err.issues,
    };
  }
  if (!err || typeof err !== 'object') return null;
  const e = /** @type {{ name?: string, message?: string, code?: number }} */ (err);
  if (e.name === 'ValidationError') {
    return {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: e.message || 'Validation failed',
      details: null,
    };
  }
  if (e.name === 'CastError') {
    return {
      status: 400,
      code: 'INVALID_ID',
      message: 'Invalid resource identifier',
      details: null,
    };
  }
  if (e.code === 11000) {
    return { status: 409, code: 'CONFLICT', message: 'Resource already exists', details: null };
  }
  return null;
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
