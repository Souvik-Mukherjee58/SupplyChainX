# Overnight 4: decisions

Decisions taken without the owner: what, why, and the alternatives.

## D1. J1: how a key is completed inside the business transaction

- **What:** the middleware puts a completion on the request: `transactionalCompletion(res, statusCode)`. Each of the five endpoints that take a key passes it to its service, and the service calls it as the last step of its transaction with the value the controller sends. The completion writes `COMPLETED`, the status code and the exact response envelope using the transaction's session. Its filter includes the lease token, so after a takeover nothing matches; it throws `409 IDEMPOTENCY_IN_PROGRESS` and the original transaction aborts. The endpoints are inventory movements, create requisition, convert to PO, receive goods and create shipment.
- **Why explicit wiring:** a hidden async context would make "which writes are idempotent" invisible at the call site. Five services gain one optional parameter, and a test checks that each endpoint completes in its transaction.
- **Body equality:** `successBody` is the envelope builder behind `sendSuccess`. The stored body is built by the same function, from the same value and request id, that the controller then sends.
- **Handlers without a transaction:** none of the five lacks one. The non-transactional path (complete when answering, with background retries, review R2) stays for handlers that do not run a transaction, and is covered by `idempotency-settle.test.js`.
- **API:** unchanged. A request whose key was taken over now gets `409 IDEMPOTENCY_IN_PROGRESS` and its write is rolled back. Before, its write committed as a duplicate.
