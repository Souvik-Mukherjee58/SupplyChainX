// @ts-check
export class AppError extends Error {
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function sendSuccess(res, data = null, meta = {}, statusCode = 200) {
  const requestId = res.locals.requestId || res.getHeader('X-Request-Id') || null;
  return res.status(statusCode).json({
    success: true,
    data,
    error: null,
    meta: {
      requestId,
      ...meta,
    },
  });
}

export function sendError(res, error, meta = {}, statusCode = 500) {
  const requestId = res.locals.requestId || res.getHeader('X-Request-Id') || null;
  return res.status(statusCode).json({
    success: false,
    data: null,
    error: {
      code: error.code || 'INTERNAL_ERROR',
      message: error.message || 'Internal server error',
      details: error.details ?? null,
    },
    meta: {
      requestId,
      ...meta,
    },
  });
}
