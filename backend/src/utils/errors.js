// Purpose: Typed HTTP/domain error hierarchy; codes must exist in the shared catalog.
// @ts-check
import { isKnownErrorCode } from '../../../shared/errorCodes.js';

export class AppError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} code
   * @param {string} message
   * @param {unknown} [details]
   */
  constructor(statusCode, code, message, details = null) {
    super(message);
    if (!isKnownErrorCode(code)) {
      throw new Error(`Unknown error code: ${code}`);
    }
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  /**
   * @param {string} [message]
   * @param {unknown} [details]
   */
  constructor(message = 'Validation failed', details = null) {
    super(400, 'VALIDATION_ERROR', message, details);
  }
}

export class UnauthorizedError extends AppError {
  /**
   * @param {string} [message]
   * @param {string} [code]
   */
  constructor(message = 'Unauthorized', code = 'UNAUTHORIZED') {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Forbidden') {
    super(403, 'FORBIDDEN', message);
  }
}

export class NotFoundError extends AppError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Resource not found') {
    super(404, 'NOT_FOUND', message);
  }
}

export class ConflictError extends AppError {
  /**
   * @param {string} [message]
   * @param {string} [code]
   * @param {unknown} [details]
   */
  constructor(message = 'Conflict', code = 'CONFLICT', details = null) {
    super(409, code, message, details);
  }
}

export class RateLimitError extends AppError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Too many requests') {
    super(429, 'RATE_LIMITED', message);
  }
}

export class ServiceUnavailableError extends AppError {
  /**
   * @param {string} [message]
   * @param {string} [code]
   */
  constructor(message = 'Service temporarily unavailable', code = 'SERVICE_UNAVAILABLE') {
    super(503, code, message);
  }
}

export class DomainError extends AppError {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number} [statusCode]
   * @param {unknown} [details]
   */
  constructor(code, message, statusCode = 400, details = null) {
    super(statusCode, code, message, details);
  }
}
