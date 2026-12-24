# Overnight 4: every remaining low finding (J3)

Each finding: what it was, the fix, the test, the commit. Sources: [overnight-3 review](../overnight-3/review.md) (R4 to R15), [overnight-2 audit](../overnight-2/audit.md), and earlier overnight reports.

| ID | Finding | Fix | Test | Commit |
| --- | --- | --- | --- | --- |
| R4 | Lead time (up to 365) plus review period (up to 90) could reach 455 days. The ML contract allowed 400, so the reorder silently fell back to the history rule. | Raised the ML and backend `protectionDays` limit to 455. Both sides take their limits from named constants (`MAX_LEAD_TIME_DAYS`, `MAX_REVIEW_PERIOD_DAYS`, `MAX_PROTECTION_DAYS`). | `backend/tests/unit/protection-days-contract.test.js` probes the real supplier and settings schemas for their maxima and checks the sum fits the backend and ML contracts ([before](../evidence/sde3-95/J3-R4-before.txt), [after](../evidence/sde3-95/J3-R4-after.txt)) | R4_COMMIT |
