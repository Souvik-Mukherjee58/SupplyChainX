// Purpose: Typed HTTP/domain error hierarchy; codes must exist in the shared catalog.
// @ts-check
import { errorCode } from '@supplychainx/shared/errorCodes';

export class AppError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} code
   * @param {string} message
   * @param {unknown} [details]
   */
  constructor(statusCode, code, message, details = null) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = errorCode(code);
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

/**
 * A call to another service failed. `retryable` says whether trying again later can succeed: true
 * for an outage (connection refused, timeout, 5xx, 429), false when the service rejected the
 * request itself (other 4xx). The worker's retry policy reads it (src/queues/retryPolicy.js).
 */
export class DependencyError extends Error {
  /**
   * @param {string} dependency
   * @param {string} message
   * @param {{ retryable: boolean, cause?: unknown }} options
   */
  constructor(dependency, message, { retryable, cause }) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'DependencyError';
    this.dependency = dependency;
    this.retryable = retryable;
  }
}

/** HTTP statuses that mean "the service is unavailable now", not "the request is wrong". */
export const isOutageStatus = (/** @type {number} */ status) =>
  status >= 500 || status === 429 || status === 408;

/** Driver errors meaning no server could be reached or selected (failover, network): retryable. */
export const MONGO_UNREACHABLE_ERROR_NAMES = new Set([
  'MongoNetworkError',
  'MongoNetworkTimeoutError',
  'MongoServerSelectionError',
]);
