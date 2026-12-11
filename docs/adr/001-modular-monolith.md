# ADR-001: Modular Monolith Backend

## Status

Accepted

## Context

SupplyChainX spans tightly coupled transactional workflows: goods receipts must atomically update purchase order status, create inventory stock movements, recalculate weighted average cost, update supplier delivery metrics, and write audit logs.

## Decision

Implement the backend as a modular monolith in Node.js (ESM) + Express under `backend/src/modules/<name>/{routes,controller,service,repository,model,schema}.js` while keeping only the Python FastAPI ML service separate for native scientific Python execution.

## Consequences

- Cross-module operations share a single MongoDB replica-set transaction (`withTransaction`) without distributed two-phase commit complexity.
- Strict module folder structure and repository boundaries keep future extraction straightforward if scale warrants it.
