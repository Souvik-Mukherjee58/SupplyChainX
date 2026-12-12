import { ZodError } from 'zod';
import { AppError, sendError } from '../utils/envelope.js';

function mapUploadOrParseError(err) {
  if (err?.name === 'MulterError') {
    const isTooLarge = err.code === 'LIMIT_FILE_SIZE';
    return {
      status: isTooLarge ? 413 : 400,
      code: isTooLarge ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR',
      message: err.message,
      details: null,
    };
  }
  if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return {
      status: 400,
      code: 'INVALID_JSON',
      message: 'Malformed JSON request body',
      details: null,
    };
  }
  return null;
}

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
  const byName = {
    ValidationError: {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: err?.message,
      details: null,
    },
    CastError: {
      status: 400,
      code: 'INVALID_ID',
      message: 'Invalid resource identifier',
      details: null,
    },
  };
  if (err?.name && byName[err.name]) return byName[err.name];
  if (err?.code === 11000) {
    return { status: 409, code: 'CONFLICT', message: 'Resource already exists', details: null };
  }
  return null;
}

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
