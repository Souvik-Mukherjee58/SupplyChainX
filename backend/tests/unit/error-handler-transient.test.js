// Purpose: A MongoDB failover or network blip is a retryable 503 with Retry-After, never an opaque 500.
import { describe, expect, it } from 'vitest';
import { createErrorHandler } from '../../src/middleware/errorHandler.js';

function fakeRes() {
  /** @type {{ status: number, body: any, headers: Record<string, string> }} */
  const out = { status: 0, body: null, headers: {} };
  const res = {
    statusCode: 200,
    locals: {},
    getHeader: (/** @type {string} */ k) => out.headers[k.toLowerCase()],
    status(/** @type {number} */ code) {
      out.status = code;
      this.statusCode = code;
      return this;
    },
    setHeader(/** @type {string} */ k, /** @type {string} */ v) {
      out.headers[k.toLowerCase()] = String(v);
    },
    json(/** @type {any} */ body) {
      out.body = body;
      return this;
    },
  };
  return { res, out };
}

/** @param {Record<string, unknown>} props @param {string[]} [labels] */
function mongoError(props, labels = []) {
  const err = Object.assign(new Error(String(props['message'] ?? 'mongo')), props);
  Object.defineProperty(err, 'hasErrorLabel', {
    value: (/** @type {string} */ l) => labels.includes(l),
  });
  return err;
}

const TRANSIENT = [
  ['primary stepped down', mongoError({ name: 'MongoServerError', code: 189 })],
  ['not writable primary', mongoError({ name: 'MongoServerError', code: 10107 })],
  ['interrupted by replica state change', mongoError({ name: 'MongoServerError', code: 11602 })],
  ['no primary for server selection', mongoError({ name: 'MongoServerSelectionError' })],
  ['network error', mongoError({ name: 'MongoNetworkError' })],
  ['network timeout', mongoError({ name: 'MongoNetworkTimeoutError' })],
  [
    'labelled retryable write',
    mongoError({ name: 'MongoServerError', code: 1 }, ['RetryableWriteError']),
  ],
  [
    'labelled transient transaction',
    mongoError({ name: 'MongoServerError', code: 1 }, ['TransientTransactionError']),
  ],
];

describe('transient database errors', () => {
  it.each(TRANSIENT)('%s is a 503 SERVICE_UNAVAILABLE with Retry-After', (_name, err) => {
    const { res, out } = fakeRes();
    createErrorHandler(null)(err, /** @type {any} */ ({}), /** @type {any} */ (res), () => {});
    expect(out.status).toBe(503);
    expect(out.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(out.headers['retry-after']).toBe('1');
  });

  it('a non-transient server error is still a 500', () => {
    const { res, out } = fakeRes();
    createErrorHandler(null)(
      mongoError({ name: 'MongoServerError', code: 2 }),
      /** @type {any} */ ({}),
      /** @type {any} */ (res),
      () => {}
    );
    expect(out.status).toBe(500);
    expect(out.headers['retry-after']).toBeUndefined();
  });
});
