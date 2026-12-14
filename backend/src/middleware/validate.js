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

/**
 * @param {{ params?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny, body?: import('zod').ZodTypeAny }} schemas
 * @returns {(req: AuthenticatedRequest, res: ExpressResponse, next: ExpressNextFunction) => void}
 */
export function validate(schemas) {
  return (req, _res, next) => {
    /** @type {Array<{ location: string } & import('zod').ZodIssue>} */
    const details = [];
    req.validated = req.validated || {};

    if (schemas.params) {
      const parsed = schemas.params.safeParse(req.params);
      if (!parsed.success) {
        details.push(...parsed.error.issues.map((i) => ({ location: 'params', ...i })));
      } else {
        for (const k of Object.keys(req.params)) {
          delete req.params[k];
        }
        Object.assign(req.params, parsed.data);
        req.validated.params = parsed.data;
      }
    }

    if (schemas.query) {
      const parsed = schemas.query.safeParse(req.query);
      if (!parsed.success) {
        details.push(...parsed.error.issues.map((i) => ({ location: 'query', ...i })));
      } else {
        Object.defineProperty(req, 'query', {
          value: parsed.data,
          writable: true,
          configurable: true,
          enumerable: true,
        });
        req.validated.query = parsed.data;
      }
    }

    if (schemas.body) {
      const parsed = schemas.body.safeParse(req.body);
      if (!parsed.success) {
        details.push(...parsed.error.issues.map((i) => ({ location: 'body', ...i })));
      } else {
        req.body = parsed.data;
        req.validated.body = parsed.data;
      }
    }

    if (details.length > 0) {
      return next(new AppError(400, 'VALIDATION_ERROR', 'Validation failed', details));
    }

    return next();
  };
}
