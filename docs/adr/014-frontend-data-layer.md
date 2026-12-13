# ADR-014: Typed Frontend Data Layer, Hook Boundary & Route Error Boundaries

## Status

Accepted

## Context

Several React pages (`RequisitionsPage.jsx`, `PurchaseOrdersPage.jsx`, `ForecastPage.jsx`, `ShipmentsPage.jsx`, `DlqAdminPage.jsx`, `AcceptInvitePage.jsx`, `AuthContext.jsx`) previously invoked `apiRequest` or `apiFetchRaw` directly inside JSX components and lacked isolated React error boundaries per route.

## Decision

1. Standardize transport in `frontend/src/api/client.js::apiRequest`, `apiFetchRaw`, `ApiError`, and `refreshAccessToken`: envelope `{ success, data, error, meta }` unwrapping, in-memory JWT storage, single-flight 401 refresh-and-retry, and `AbortController` `15s` request timeouts with external `signal` forwarding.
2. Restrict components and pages to domain TanStack Query hooks (`frontend/src/hooks/*.js` and `frontend/src/api/auth.js`); zero components import `api/client.js` or call `fetch` directly.
3. Wrap every application route inside `frontend/src/components/RouteErrorBoundary.jsx::RouteErrorBoundary` (configured in `frontend/src/App.jsx`) so render errors isolate cleanly with retry recovery (`resetBoundary`) and consistent `StateViews.jsx` loading/empty/error UI.
4. Enforce `<= 200` lines on UI components (`<= 300` on pages/hooks), `complexity <= 10`, `max-depth <= 3`, `jsx-a11y/recommended`, `react-hooks/exhaustive-deps: error`, and `import-x/order` in `eslint.config.js`.

## Consequences

- Presentational components and pages stay concise, keyboard-accessible, and resilient to isolated rendering or network failures.
- All server state invalidation and caching keys live uniformly in query hooks.
