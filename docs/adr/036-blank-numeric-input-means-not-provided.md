# ADR-036: A Blank Numeric Input Means "Not Provided", Never Zero

## Status

Accepted. Resolves the open item in [ADR-021](021-frontend-form-schema-parity.md).

## Context

The form schemas used `z.coerce.number()`, which turns an empty input (`''`) into `0`. `.min(0)` and `.optional()` both accept `0`, so a blank field was silently sent as zero:

- **Movement form:** a receipt or adjustment entered without a cost was sent with `unitCostPaise: 0` and valued at zero. That corrupts the weighted-average cost. The API's own fallback (product cost for receipts, running average for adjustments, `backend/src/modules/inventory/movementMath.js`) never ran.
- **Requisition form:** the cost field defaulted to a hard-coded `1000` paise (₹10) for every product, and a cleared field was sent as `0`. Either way the API's product-cost fallback (`backend/src/modules/procurement/requisitionHelpers.js`) never ran.
- **Product form:** a blank cost was saved as `0`, even though the API requires a cost.

End to end, a receipt entered with a blank cost showed a valuation of ₹0.00 ([before](../evidence/group-b/b7/e2e-blank-cost-before-fix.txt)).

## Decision

1. `frontend/src/schemas/index.js` reads every numeric input through one rule (`blankAsMissing`). A blank or whitespace-only field is "not provided"; anything else is converted to a number and validated as before (integer, minimum).
2. **Optional fields** (`optionalNonNegativeInt`): blank is left out of the request, so the API applies its default or fallback.
3. **Required fields** (`requiredNonNegativeInt`): blank is a validation error with a field-specific message, and nothing is sent.
4. An explicit `0` is a real value wherever the field allows it, and is sent as `0`.
5. The requisition form has no default cost. It shows the selected product's cost as the value used when the field is left blank.
6. The backend is unchanged: it already treats an omitted cost and an explicit `0` differently. `backend/tests/integration/unit-cost-fallback.test.js` pins that contract.
7. The same rule covers the non-money fields that had the same defect: warehouse capacity is required (blank is "Capacity is required"); reorder point and safety stock are optional, so a blank is left out and the API defaults of 10 and 5 apply, which the form states. Before this, a blank reorder point was saved as `0`, which quietly turned off low-stock reordering for that product.

## Proof

- `frontend/tests/BlankMoneyInputs.test.jsx` checks the request bodies the pages actually send. A blank receipt, cleared or adjustment cost is omitted; an untouched requisition cost is omitted, with no hidden default; typed costs and an explicit `0` are sent as typed; a blank product cost is refused. 7 of 9 fail on the old code ([before](../evidence/group-b/b7/money-before-fix.txt)).
- `frontend/e2e/blank-cost.spec.js` runs through the real stack: a receipt entered with a blank cost is valued at the product's cost (₹20.00 each, ₹80.00 for four).
- `backend/tests/integration/unit-cost-fallback.test.js` checks the contract: an omitted cost gets the product's cost or the running average; an explicit `0` is valued at zero.
- `frontend/tests/BlankNumericInputs.test.jsx`: a blank capacity is refused with nothing sent, blank reorder point and safety stock are left out, and explicit zeros are sent. 2 of 4 fail on the old code ([before](../evidence/group-b/b7/non-money-before-fix.txt)). `backend/tests/integration/numeric-defaults-contract.test.js` pins the API side: defaults of 10 and 5, explicit zeros kept, capacity required.

## Consequences

Records already saved with a zero cost because of this defect are not changed; correcting them would need a data migration. A user who means "free" must now type `0`.
