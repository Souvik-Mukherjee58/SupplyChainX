import { AppError } from '../utils/envelope.js';

export function validate(schemas) {
  return (req, _res, next) => {
    const details = [];
    req.validated = req.validated || {};

    if (schemas.params) {
      const parsed = schemas.params.safeParse(req.params);
      if (!parsed.success) {
        details.push(...parsed.error.issues.map((i) => ({ location: 'params', ...i })));
      } else {
        req.params = parsed.data;
        req.validated.params = parsed.data;
      }
    }

    if (schemas.query) {
      const parsed = schemas.query.safeParse(req.query);
      if (!parsed.success) {
        details.push(...parsed.error.issues.map((i) => ({ location: 'query', ...i })));
      } else {
        req.query = parsed.data;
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
