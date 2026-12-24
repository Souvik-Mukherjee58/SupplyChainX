# Runbook: review zero-value records left by blank form fields (B7 follow-up)

**Why.** Before [ADR-036](../adr/036-blank-numeric-input-means-not-provided.md), the web forms sent a blank numeric field as `0`. A receipt entered without a cost was valued at ₹0, a requisition line could be priced at ₹0, and a blank reorder point turned low-stock reordering off for that product. The forms are fixed. Records saved before the fix may still hold those zeros.

**What the script does.** `backend/scripts/audit/findZeroValueRecords.js` lists, per check and per org, the records with a 0 where a blank could have been saved:

| Check                            | Collection                                       | What the 0 did                                               |
| -------------------------------- | ------------------------------------------------ | ------------------------------------------------------------ |
| `stock_movements_zero_cost`      | receipts and adjustments with `unitCostPaise: 0` | Stock valued at 0; the weighted-average cost was pulled down |
| `requisition_lines_zero_cost`    | requisitions with a line at 0                    | The line was priced at 0 instead of the product cost         |
| `purchase_order_lines_zero_cost` | purchase orders with a line at 0                 | Usually copied from a requisition line                       |
| `products_zero_cost`             | products with `unitCostPaise: 0`                 | Receipts without a cost fall back to 0                       |
| `products_zero_reorder_point`    | products with `reorderPoint: 0`                  | Low-stock reordering is effectively off                      |
| `warehouses_zero_capacity`       | warehouses with `capacityUnits: 0`               | Capacity shown as 0 (no stock check reads it today)          |

It is **read-only**: it only counts and reads, and it changes nothing. A 0 can be a real value (a free sample, a product deliberately not reordered), so every record is a candidate for review, not an error. Test: `backend/tests/integration/zero-value-records.test.js`.

**Run it**

1. From `backend/`, with `MONGO_URI` pointing at the database: `node scripts/audit/findZeroValueRecords.js`. It prints JSON: for each check, `count`, `byOrg` and up to 20 sample records (oldest first). Add `--all` for every record.
2. Records created after ADR-036 was deployed cannot come from a blank field; the `createdAt` in the samples tells them apart.

**What to do with the results** (an owner decision; nothing is corrected automatically)

- **Movements valued at 0.** Do not edit movements: the ledger is append-only. If the stock value matters, record a correcting adjustment with the right cost, and note the original movement in its reference.
- **Requisition or PO lines at 0.** Open drafts can be edited in the app. Approved or converted documents should be corrected through the normal procurement flow.
- **Products at cost 0 or reorder point 0.** Edit the product in the app if the 0 was not intended. A reorder point of 0 means the product is never reordered automatically.
- **Warehouses at capacity 0.** Edit the warehouse.

Ask each affected org's owner before changing their data: only they know which zeros were intended.
