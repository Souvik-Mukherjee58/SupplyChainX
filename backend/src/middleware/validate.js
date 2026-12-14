// Purpose: Parses params/query/body with Zod once and stores typed results so controllers never re-validate.
// @ts-check
import { AppError } from '../utils/envelope.js';

/** @typedef {import('../types/common.js').AuthenticatedRequest} AuthenticatedRequest */
/** @typedef {import('../types/common.js').ExpressResponse} ExpressResponse */
/** @typedef {import('../types/common.js').ExpressNextFunction} ExpressNextFunction */

/**
 * Retrieve middleware-validated request data with inferred Zod schema type.
 * @template {import('zod').ZodTypeAny} S
 * @param {AuthenticatedRequest} req
 * @param {'body' | 'query' | 'params'} part
 * @param {S} _schema
 * @returns {import('zod').infer<S>}
 */
export function getValidated(req, part, _schema) {
  // Single documented escape cast: middleware validate() already parsed and stored the schema output on req.validated.
  return /** @type {import('zod').infer<S>} */ (req.validated?.[part] ?? req[part]);
}

/** @type {ReadonlyArray<'params' | 'query' | 'body'>} */
const REQUEST_PARTS = ['params', 'query', 'body'];

/**
 * Each request part is replaced differently: Express keeps `params` by reference, exposes
 * `query` as a getter (so it must be redefined), and lets `body` be reassigned directly.
 * @type {Record<'params' | 'query' | 'body', (req: AuthenticatedRequest, data: unknown) => void>}
 */
const APPLY_PARSED = {
  params(req, data) {
    for (const k of Object.keys(req.params)) {
      delete req.params[k];
    }
    Object.assign(req.params, data);
  },
  query(req, data) {
    Object.defineProperty(req, 'query', {
      value: data,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  },
  body(req, data) {
    req.body = data;
  },
};

/**
 * @param {{ params?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny, body?: import('zod').ZodTypeAny }} schemas
 * @returns {(req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => void}
 */
export function validate(schemas) {
  /** @type {(req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => void} */
  const middleware = (req, _res, next) => {
    /** @type {Array<{ location: string } & import('zod').ZodIssue>} */
    const details = [];
    const validated = req.validated || {};
    req.validated = validated;

    for (const part of REQUEST_PARTS) {
      const schema = schemas[part];
      if (!schema) continue;
      const parsed = schema.safeParse(req[part]);
      if (!parsed.success) {
        details.push(...parsed.error.issues.map((i) => ({ location: part, ...i })));
        continue;
      }
      APPLY_PARSED[part](req, parsed.data);
      validated[part] = parsed.data;
    }

    if (details.length > 0) {
      return next(new AppError(400, 'VALIDATION_ERROR', 'Validation failed', details));
    }

    return next();
  };
  // Route metadata only (read by backend/scripts/generateOpenApi.js); request handling ignores it.
  return Object.assign(middleware, { routeDoc: { schemas } });
}
