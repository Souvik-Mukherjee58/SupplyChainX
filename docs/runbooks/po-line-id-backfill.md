# Runbook: backfill purchase-order line ids

**Why.** Since commit `6e0ae81`, every PO line has its own `_id`, and a receipt can name the line it is for. POs stored before then have lines without ids. Those still receive by product when each product appears once. A legacy PO that orders the same product on two lines is refused with `AMBIGUOUS_RECEIPT_LINE`, because the server will not guess which line was meant. Until its lines have ids, it cannot be received.

**What the backfill does.** `backend/scripts/migrations/backfillPoLineIds.js` sets a new `_id` on each line that lacks one and bumps the PO's `version`. Line order, quantities, prices and every other field are left as they are. Each write is conditional on the version it read, so a receipt that lands at the same time wins, and that PO is reported as skipped. A second run changes nothing. Tests: `backend/tests/integration/po-legacy-lines.test.js`.

**Run it**

1. Back up the database ([backup-restore.md](backup-restore.md)).
2. Dry run, from `backend/` with `MONGO_URI` pointing at the database: `node scripts/migrations/backfillPoLineIds.js`. It lists each PO it would change, flags those with repeated products, and writes nothing.
3. Apply: `node scripts/migrations/backfillPoLineIds.js --apply`. The last line is a JSON report: `candidates`, `updated`, `skippedStale`, `withRepeatedProducts`.
4. If `skippedStale` is above 0, run `--apply` again.

**Side effect.** Anyone with a receive dialog open on a backfilled PO gets a 409 conflict on submit and reloads. The version bump is what stops a stale line list from being written.
