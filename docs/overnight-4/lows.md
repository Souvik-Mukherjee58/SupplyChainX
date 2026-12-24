# Overnight 4: every remaining low finding (J3)

Each finding: what it was, the fix, the test, the commit. Sources: [overnight-3 review](../overnight-3/review.md) (R4 to R15), [overnight-2 audit](../overnight-2/audit.md), and earlier overnight reports.

| ID | Finding | Fix | Test | Commit |
| --- | --- | --- | --- | --- |
| R4 | Lead time (up to 365) plus review period (up to 90) could reach 455 days. The ML contract allowed 400, so the reorder silently fell back to the history rule. | Raised the ML and backend `protectionDays` limit to 455. Both sides take their limits from named constants (`MAX_LEAD_TIME_DAYS`, `MAX_REVIEW_PERIOD_DAYS`, `MAX_PROTECTION_DAYS`). | `backend/tests/contracts/protection-days-contract.test.js` probes the real supplier and settings schemas for their maxima and checks the sum fits the backend and ML contracts ([before](../evidence/sde3-95/J3-R4-before.txt), [after](../evidence/sde3-95/J3-R4-after.txt)) | `30c40d8` |
| R5 | The lead time behind a draft's quantity came from the supplier read before the transaction, while the supplier on the draft was re-read inside it, so the two could differ. | `ReorderInputs` records the supplier it was computed for. Inside the transaction the prepared forecast is used only if that is still the supplier the draft names; otherwise the quantity is recomputed (history-only) for the draft's supplier. | `backend/tests/integration/reorder-supplier-consistency.test.js` ([before](../evidence/sde3-95/J3-R5-before.txt), [after](../evidence/sde3-95/J3-R5-after.txt)) | `ad6fbd0` |
