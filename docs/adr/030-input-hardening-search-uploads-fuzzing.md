# ADR-030: Literal Search, Bounded Uploads, and a Fuzzer as a Gate

## Status

Accepted

## Context

The Phase 3 fuzzer (`scripts/fuzz/fuzz-api.mjs`) sent 13,522 requests to every list and filter parameter of the API. 18 of them returned 500 ([before](../evidence/phase3/fuzz-before-fix.txt)). In every case the cause was the products, warehouses and suppliers search: the raw term went into Mongo's `$regex`, so `(`, `[`, `\` or a NUL byte was an invalid pattern, and a term like `(a+)+$` would have run as a regex.

The only upload path is supplier documents (multer multipart plus `file-type` magic-byte sniffing). There is no content parser such as a CSV import.

## Decision

1. Search is literal. `backend/src/utils/search.js::literalMatch` escapes every regex metacharacter and matches case-insensitively, and all three repositories use it. `backend/src/utils/pagination.js::paginationQuerySchema` bounds `search` to 200 characters and refuses NUL bytes with a 400.
2. Uploads stay on the request path. Sniffing is bounded by the 2 MB multer limit, and its cost was measured as linear on adversarial input, so no worker thread is needed. The proof below keeps that claim honest: if sniffing ever became super-linear, or blocked the event loop, `/ready` would miss its budget and the test would fail.
3. The fuzzer is a CI step in the `k6-smoke` job against the Compose stack, and fails on any 5xx or dropped connection. Locally it runs with `npm run fuzz` against `backend/tests/e2e-server.js`. It is seeded, so a failing case can be reproduced.

## Proof

- `backend/tests/integration/search-input.test.js`: for all three lists, regex metacharacters and catastrophic patterns are 200 and literal, NUL and over-long terms are 400, and names containing `(M8)` or `[Parts]` are found while `.*` matches nothing. 16 of 31 cases failed before the fix ([before](../evidence/phase3/search-input-before-fix.txt)).
- [fuzz.txt](../evidence/phase3/fuzz.txt): the same 13,522 requests after the fix, 0 x 5xx.
- `backend/tests/integration/upload-limits.test.js`: each adversarial 1 MB input (zeros, a ZIP local-header flood, multipart boundary noise, PDF then junk) is sniffed in under 250 ms, at most about linearly against 256 KB. Over 2 MB is 413 `FILE_TOO_LARGE`. Unknown and mismatched types are 400. `/ready` answers in under 200 ms while six worst-case 2 MB uploads are processed; three are stored (201) and three refused (400).

## Consequences

Search can no longer use regex syntax, which no UI relied on. Adding a heavy parser to the upload path later means moving it off the request thread first, or the `/ready` test fails.
