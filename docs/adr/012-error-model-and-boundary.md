# ADR-012: Unified Error Hierarchy & Single HTTP Error Boundary

## Status

Accepted

## Context

Previously, ad-hoc `res.status().json(...)` responses appeared outside the error middleware (`backend/src/app.js` and `backend/src/modules/auth/routes.js`), and services threw generic `AppError(status, code, msg)` instances without semantic subclasses.

## Decision

1. Define a typed exception hierarchy in `backend/src/utils/errors.js` (`AppError`, `ValidationError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `RateLimitError`, `ServiceUnavailableError`, `DomainError`) and re-export it from `backend/src/utils/envelope.js::AppError`.
2. Enforce ESLint `no-restricted-syntax` to forbid calling `res.status(...)` / `.json(...)` outside `backend/src/middleware/errorHandler.js` and `backend/src/utils/envelope.js::sendSuccess` / `sendError`.
3. Map all thrown `AppError` subclasses, `ZodError`, Multer upload limits (`FILE_TOO_LARGE`), malformed JSON (`SyntaxError` / `entity.parse.failed`), and Mongo duplicate keys (`11000` -> `409 CONFLICT`) exclusively in `backend/src/middleware/errorHandler.js::createErrorHandler` into the shared `{ success, data, error, meta }` envelope.

## Consequences

- Every HTTP error (express, Multer, rate-limit, Zod, domain conflict, 404) passes through one observable boundary with consistent `requestId` correlation and secret-safe logging.
- Express services stay pure: they throw semantic domain errors instead of formatting HTTP responses.
