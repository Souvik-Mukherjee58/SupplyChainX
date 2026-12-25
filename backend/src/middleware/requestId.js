// Purpose: Assigns or propagates X-Request-Id so logs, audit rows and ML calls can be correlated. A client's id is kept only when it is a plain correlation token (audit-1 F32).
// @ts-check
import crypto from 'node:crypto';

/** @typedef {import('../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../types/common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('../types/common.js').ExpressNextFunction} ExpressNextFunction */

/**
 * What an upstream correlation id looks like: 1 to 64 letters, digits, '.', '_', ':' or '-'
 * (UUIDs, trace ids, gateway ids). Anything else is replaced, so a request id stored on an audit
 * row or sent to ML is always bounded and inert. It correlates requests; it does not prove who
 * sent them (the audit row's actor fields do that).
 */
const CORRELATION_ID = /^[A-Za-z0-9._:-]{1,64}$/;

/**
 * @param {AuthenticatedRequest} req
 * @param {ExpressResponse} res
 * @param {ExpressNextFunction} next
 */
export function requestIdMiddleware(req, res, next) {
  const incoming = req.headers['x-request-id'];
  const candidate = typeof incoming === 'string' ? incoming.trim() : '';
  const id = CORRELATION_ID.test(candidate) ? candidate : crypto.randomUUID();
  req.id = id;
  res.locals.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}
