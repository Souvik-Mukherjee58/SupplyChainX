// Purpose: Single catalog of API/domain error codes shared by backend, frontend, and ML service.
// @ts-check

/** @typedef {'4xx' | '5xx' | 'client'} ErrorFamily */

/**
 * @typedef {object} ErrorCodeEntry
 * @property {string} code
 * @property {number} status
 * @property {string} message
 * @property {ErrorFamily} family
 * @property {boolean} [reachable]
 * @property {string} [note]
 */

/** @type {readonly ErrorCodeEntry[]} */
export const ERROR_CODE_CATALOG = Object.freeze([
  { code: 'VALIDATION_ERROR', status: 400, message: 'Validation failed', family: '4xx' },
  { code: 'INVALID_JSON', status: 400, message: 'Malformed JSON body', family: '4xx' },
  { code: 'INVALID_ID', status: 400, message: 'Malformed resource identifier', family: '4xx' },
  { code: 'INVALID_CURSOR', status: 400, message: 'Malformed pagination cursor', family: '4xx' },
  {
    code: 'INVALID_MONEY_AMOUNT',
    status: 400,
    message: 'Amount must be a non-negative integer',
    family: '4xx',
  },
  {
    code: 'INVALID_QUANTITY',
    status: 400,
    message: 'Quantity must be a non-negative integer',
    family: '4xx',
  },
  { code: 'INVALID_DATE_RANGE', status: 400, message: 'Date range is invalid', family: '4xx' },
  {
    code: 'INVALID_BRAND_ID',
    status: 400,
    message: 'Identifier failed brand validation',
    family: '4xx',
  },
  {
    code: 'INSUFFICIENT_STOCK',
    status: 400,
    message: 'Insufficient stock for movement',
    family: '4xx',
  },
  {
    code: 'INVALID_RECEIPT_ITEM',
    status: 400,
    message: 'Product is not part of this PO',
    family: '4xx',
  },
  {
    code: 'OVER_RECEIPT',
    status: 400,
    message: 'Receipt exceeds remaining ordered quantity',
    family: '4xx',
  },
  {
    code: 'INVALID_INVITE',
    status: 400,
    message: 'Invitation is invalid or expired',
    family: '4xx',
  },
  {
    code: 'SELF_ROLE_CHANGE',
    status: 400,
    message: 'Users cannot change their own role',
    family: '4xx',
  },
  {
    code: 'SELF_APPROVAL_FORBIDDEN',
    status: 403,
    message: 'Approver cannot be the requester',
    family: '4xx',
  },
  {
    code: 'TOKEN_REUSE_DETECTED',
    status: 401,
    message: 'Refresh token reuse detected',
    family: '4xx',
  },
  { code: 'EMPTY_FILE', status: 400, message: 'Uploaded file cannot be empty', family: '4xx' },
  {
    code: 'INVALID_FILE_SIGNATURE',
    status: 400,
    message: 'File signature could not be verified',
    family: '4xx',
  },
  {
    code: 'UNSUPPORTED_MEDIA_TYPE',
    status: 415,
    message: 'Uploaded media type is not allowed',
    family: '4xx',
  },
  { code: 'UPLOAD_ERROR', status: 400, message: 'Upload failed', family: '4xx' },
  { code: 'INVALID_PATH', status: 400, message: 'Invalid storage path', family: '4xx' },
  { code: 'INVALID_TRANSITION', status: 409, message: 'Illegal status transition', family: '4xx' },
  {
    code: 'INVALID_STATE',
    status: 409,
    message: 'Operation is illegal in the current state',
    family: '4xx',
  },
  { code: 'UNAUTHORIZED', status: 401, message: 'Unauthorized', family: '4xx' },
  { code: 'INVALID_CREDENTIALS', status: 401, message: 'Invalid email or password', family: '4xx' },
  { code: 'FORBIDDEN', status: 403, message: 'Forbidden', family: '4xx' },
  { code: 'NOT_FOUND', status: 404, message: 'Resource not found', family: '4xx' },
  { code: 'CONFLICT', status: 409, message: 'Resource conflict', family: '4xx' },
  { code: 'EMAIL_EXISTS', status: 409, message: 'Email already registered', family: '4xx' },
  {
    code: 'ALREADY_REPLAYED',
    status: 409,
    message: 'Dead-letter job has already been replayed',
    family: '4xx',
  },
  {
    code: 'IDEMPOTENCY_KEY_CONFLICT',
    status: 422,
    message: 'Idempotency key reused with a different payload',
    family: '4xx',
  },
  {
    code: 'IDEMPOTENCY_IN_PROGRESS',
    status: 409,
    message: 'Idempotency key is already in progress',
    family: '4xx',
  },
  {
    code: 'FILE_TOO_LARGE',
    status: 413,
    message: 'Document size cannot exceed 2MB',
    family: '4xx',
  },
  { code: 'RATE_LIMITED', status: 429, message: 'Too many requests', family: '4xx' },
  { code: 'RATE_LIMIT_EXCEEDED', status: 429, message: 'Too many requests', family: '4xx' },
  { code: 'INTERNAL_ERROR', status: 500, message: 'Internal server error', family: '5xx' },
  { code: 'ML_INTERNAL_ERROR', status: 500, message: 'ML service internal error', family: '5xx' },
  {
    code: 'ML_REGISTRY_INTEGRITY',
    status: 500,
    message: 'Model registry integrity failure',
    family: '5xx',
  },
  {
    code: 'ML_REGISTRY_CAS_CONFLICT',
    status: 409,
    message: 'Model registry CAS conflict',
    family: '4xx',
  },
  {
    code: 'ML_MODEL_UNAVAILABLE',
    status: 503,
    message: 'Requested ML model is not loaded',
    family: '5xx',
  },
  {
    code: 'ML_DETECTOR_UNFITTED',
    status: 500,
    message: 'Anomaly detector is not fitted',
    family: '5xx',
  },
  { code: 'ML_SERVICE_ERROR', status: 502, message: 'ML service returned an error', family: '5xx' },
  {
    code: 'ML_SERVICE_UNAVAILABLE',
    status: 503,
    message: 'ML service is unreachable',
    family: '5xx',
  },
  {
    code: 'SERVICE_UNAVAILABLE',
    status: 503,
    message: 'Service temporarily unavailable',
    family: '5xx',
  },
  {
    code: 'REQUEST_FAILED',
    status: 0,
    message: 'Request failed',
    family: 'client',
    note: 'Frontend fallback when a non-2xx response carries no error code.',
  },
  {
    code: 'UPLOAD_FAILED',
    status: 0,
    message: 'Upload failed',
    family: 'client',
    note: 'Frontend fallback when an upload response carries no error code.',
  },
  {
    code: 'DOWNLOAD_FAILED',
    status: 0,
    message: 'Download failed',
    family: 'client',
    note: 'Frontend error for a non-2xx raw download.',
  },
  {
    code: 'HTTP_404',
    status: 404,
    message: 'Starlette HTTPException mapped by ML service',
    family: '4xx',
    reachable: false,
    note: 'FastAPI/Starlette status-to-code mapping; reachable only via unhandled HTTPException.',
  },
  {
    code: 'HTTP_405',
    status: 405,
    message: 'Method not allowed (Starlette HTTPException mapped by ML service)',
    family: '4xx',
    reachable: false,
    note: 'FastAPI/Starlette status-to-code mapping for a wrong HTTP method on a known route.',
  },
]);

/** @type {Readonly<Record<string, ErrorCodeEntry>>} */
export const ERROR_CODES = Object.freeze(
  Object.fromEntries(ERROR_CODE_CATALOG.map((entry) => [entry.code, entry]))
);

/**
 * @param {string} code
 * @returns {boolean}
 */
export function isKnownErrorCode(code) {
  return Object.prototype.hasOwnProperty.call(ERROR_CODES, code);
}

/**
 * Return a catalogued code, failing fast so call sites cannot drift from the catalog.
 * @param {string} code
 * @returns {string}
 */
export function errorCode(code) {
  if (!isKnownErrorCode(code)) {
    throw new Error(`Unknown error code: ${code}`);
  }
  return code;
}
