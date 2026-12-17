# Brief for the independent audit (Phase 6)

This brief is for a **fresh session** started by the owner, not a subagent of the session that made the changes. The auditor reads every diff since the baseline, attacks the running stack, and writes `round-N.md` in this folder. Three rounds at most.

## Scope

- Diffs: `git log --oneline 783b52a..HEAD`, then `git diff 783b52a..HEAD -- backend frontend ml-service shared scripts ops`.
- Gates under audit: SDE-2 (correctness, tenancy, tests that would catch regressions) and SDE-3 (concurrency, ordering, failure handling, limits, operability).
- The claims to verify are in `docs/adr/026-*` to the latest ADR, `docs/security.md`, `docs/slo.md`, `docs/quality/mutation-survivors.md` and `docs/quality/blockers.md`. Every claim cites a test or an evidence file; check that the cited thing exists and proves what is claimed.

## Running the stack locally without Docker

```
cd backend
E2E_API_RATE_LIMIT=1000000 node tests/e2e-server.js   # API on :4000 with in-memory MongoDB
```

On the owner's Windows machine, run Node tools from `A:\SupplyChainX` (upper-case drive), and set `TEMP`/`TMP` to a folder on `A:` (C: is full). With Docker available: `docker compose up -d --build --wait`.

## What to attack

1. **Tenancy:** cross-org ids on every route; list filters with another org's ids; search and pagination that could leak rows across orgs.
2. **Ordering and exactly-once:** outbox events of one aggregate; retries; DLQ replay; two workers; Idempotency-Key reuse with a different body; parallel identical requests.
3. **Uploads and limits:** sizes around 2 MB; spoofed types; multipart edge cases; slow-loris style uploads while watching `/ready`; rate limits per IP and per user.
4. **Input:** `npm run fuzz` plus hand-written cases (cursors, dates, unicode digits, prototype keys, very long values). Any 5xx is a finding.
5. **Auth:** refresh rotation and reuse, logout, cookie attributes with `COOKIE_SAMESITE=none`, CORS from foreign origins, `/metrics` with and without the token in production mode.
6. **Failure:** stop Redis or the ML service during writes; restart them; check recovery without restarts.

## Severity

| Level | Meaning                                                                                                              |
| ----- | -------------------------------------------------------------------------------------------------------------------- |
| S0    | Data loss, cross-tenant data exposure, auth bypass, or remote crash                                                  |
| S1    | Wrong results or lost/duplicated work under realistic conditions; a security control that does not hold              |
| S2    | A claim in the docs that the code or tests do not support; a missing test for a stated guarantee; a 5xx on bad input |
| S3    | Hardening or clarity improvements                                                                                    |

## Report format (`round-N.md`)

For each finding: id, severity, the exact reproduction (command or test), observed vs expected, and the file and line. End with a table of counts per severity, and the list of findings fixed since the previous round with the commit that fixed them. S0, S1 and S2 must be fixed before the next round. An S1 still open after round 3 is recorded as open in `docs/quality/blockers.md`.
