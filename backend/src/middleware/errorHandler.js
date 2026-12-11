import { ZodError } from 'zod';
import { AppError, sendError } from '../utils/envelope.js';

export function createErrorHandler(logger) {
  return (err, req, res, _next) => {
    if (err instanceof AppError) {
      return sendError(
        res,
        { code: err.code, message: err.message, details: err.details },
        {},
        err.statusCode
      );
    }

    if (err instanceof ZodError) {
      return sendError(
        res,
        { code: 'VALIDATION_ERROR', message: 'Validation failed', details: err.issues },
        {},
        400
      );
    }

    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      return sendError(
        res,
        { code: 'INVALID_JSON', message: 'Malformed JSON request body', details: null },
        {},
        400
      );
    }

    if (err?.name === 'ValidationError') {
      return sendError(
        res,
        { code: 'VALIDATION_ERROR', message: err.message, details: null },
        {},
        400
      );
    }

    if (err?.name === 'CastError') {
      return sendError(
        res,
        { code: 'INVALID_ID', message: 'Invalid resource identifier', details: null },
        {},
        400
      );
    }

    if (err?.code === 11000) {
      return sendError(
        res,
        { code: 'CONFLICT', message: 'Resource already exists', details: null },
        {},
        409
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
