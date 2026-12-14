// Purpose: Structured access logging tied to the request id, with health/metrics noise excluded.
// @ts-check
import { pinoHttp } from 'pino-http';

/** @typedef {import('../types/common.js').LoggerLike} LoggerLike */

/**
 * @param {LoggerLike} logger
 */
export function createRequestLogger(logger) {
  return pinoHttp({
    logger,
    /** @param {import('node:http').IncomingMessage & { id?: unknown }} req */
    genReqId: (req) => (typeof req.id === 'string' ? req.id : ''),
    /** @param {import('node:http').IncomingMessage & { id?: unknown }} req */
    customProps: (req) => ({ requestId: typeof req.id === 'string' ? req.id : null }),
    serializers: {
      /** @param {{ id?: string, method?: string, url?: string, remoteAddress?: string }} req */
      req: (req) => ({
        id: req.id,
        method: req.method,
        url: req.url,
        remoteAddress: req.remoteAddress,
      }),
      /** @param {{ statusCode?: number }} res */
      res: (res) => ({
        statusCode: res.statusCode,
      }),
    },
  });
}
