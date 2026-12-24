# ADR-044: Reorders at a Lead-Time Demand Quantile

## Status

Accepted (overnight 3, item H1). Changes the order quantity of automatic reorders. The point forecast and its per-stratum policy ([ADR-040](040-per-stratum-forecast-policy.md)) are unchanged.

## Context

Automatic reorders ordered the point forecast over the supplier's lead time plus the product's safety stock (a unit count, default 5). The point forecast is chosen per stratum for WAPE, and WAPE favours a median-like forecast: on held-out weeks it runs 21% to 49% low. An order sized from it under-covers demand.

The [held-out simulation](../evidence/sde3-9b/H1-summary.md) measures the result. With weekly review and lead times of 1, 2 and 4 weeks, the old rule had stock at the end of only 24% to 78% of weeks, depending on the stratum. It met 11% to 30% of demand from stock.

## Decision

A reorder tops stock up to the demand over the **protection period** that is not exceeded with probability equal to the **target service level**. The protection period is lead time plus review period.

- **Service level:** the product's `serviceLevel` if set, otherwise the org's (`GET/PATCH /api/v1/procurement/reorder-settings`, permission `org:read`/`org:update`), otherwise 95%. Allowed range: 0.5 to 0.995.
- **Review period:** the org's `reviewPeriodDays`, default 7.
- **Lead time:** the chosen supplier's `leadTimeDays`. A product with no linked supplier, or a supplier document without a lead time, uses **14 days**, the horizon used before H1. The draft is flagged (`reorderPlan.leadTimeDefaulted`, and its notes ask a buyer to check).
- **Quantity:** `ceil(quantile) - on hand - on order`. The F4 on-order logic is unchanged. When stock on hand or on order already reaches the level, no draft is created (`covered_by_stock_on_hand` / `covered_by_stock_on_order`). Before H1 at least 1 unit was always ordered.
- **Record:** the requisition stores `reorderPlan`: service level, reorder level, quantile, quantile method, mean lead-time demand, lead time (and whether it was defaulted), review period, protection period, on hand, on order, quantity, forecast source and model. The audit row and the notification carry the same fields.

### Where the quantile comes from

The ML service computes it (`/forecast` with `serviceLevel` and `protectionDays`; the response's `leadTimeDemand`). The method is chosen per demand stratum and stored in the `demand_forecast` artifact under `lead_time_quantile` (`ml-service/app/lead_time_quantile.py`). Three methods are candidates:

| Method             | What it does                                                                                                                                                                | Suits                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `forecast_error`   | Point forecast over the period, plus the service-level quantile of backtest errors for that stratum and period length. Errors are measured per week of the SKU's own level. | Strata whose point forecast tracks demand |
| `markov_bootstrap` | Weeks with and without demand follow a two-state Markov chain fitted to the SKU's last 52 weeks. Sizes are drawn from its non-zero weeks; 2,000 seeded paths.               | Intermittent demand (zeros, clumping)     |
| `normal`           | Mean + z·sd of weekly demand, scaled to the period.                                                                                                                         | Smooth demand; the simple rule            |

Selection is done on calibration data only: the 160 SKUs the G1 policy was fitted on, weeks before week 79. Each candidate is simulated, and its stock is divided by the stock the normal rule needs to reach the same service, with z found by bisection. Candidates more than 3 points from the target are dropped. Intermittent SKUs use `markov_bootstrap`, because the brief asks for a method that models zero weeks. Elsewhere, a method other than the simple rule must save more than 5% of stock.

The result is `normal` for slow, medium and fast SKUs and `markov_bootstrap` for intermittent ones. `forecast_error` needed 33% less stock than the normal rule for medium SKUs, but it reached 98.2% cycle service on calibration, just outside the tolerance, so the rule dropped it.

Part weeks interpolate between whole weeks. When the ML service is unavailable, has too little history, or is an older version without quantiles, the backend uses the same normal rule on the SKU's weekly history (`normal_history`). With fewer than 4 weeks of history it cannot measure spread, so it adds the product's safety stock to the mean instead (`mean_plus_safety_stock`). Reorders now send a year of daily history to the forecast instead of 90 days, matching what the simulation evaluated.

## Alternatives considered

- **Quantile regression** (a model trained for the 95th percentile): another training pipeline and model per service level. The service level is configurable per org and per product, so it would need a model per level, or a level grid with interpolation.
- **Shifting the point forecast** (a bias-corrected forecast plus safety stock): G1 showed calibration that removes bias costs WAPE. And a mean is still not a quantile.
- **Recalibrating each method's nominal level on calibration weeks:** calibration weeks were calmer than the evaluation weeks (all methods over-covered there), so this would have lowered levels into an under-covering season.

## Consequences

- Held-out service is within 3 points of 95% in every stratum (92.1% to 95.5% cycle service, against 23.7% to 77.7% before), holding 9 to 17 times the stock of the old rule, which under-ordered.
- Stock is higher than the simple rule's, with that rule's z tuned on the evaluation weeks to reach the same service: 3.0% for slow SKUs, 0.5% for fast and 3.5% for intermittent. Medium SKUs use 1.8% less. The H1 stock target is not met in three strata (report, open items).
- Requisition documents gain `reorderPlan` (additive). The ML forecast contract gains optional request fields and a nullable response field. An ML service that sends no quantile still works, through the history-only rule.

## Proof

- `ml-service/tests/test_reorder_policy_heldout.py`: service within 3 points per stratum on held-out SKUs and weeks, better than the old rule, stock within 4% of the matched simple rule; the evaluation SKUs are disjoint from the fit SKUs.
- `ml-service/tests/test_lead_time_quantile.py`: each method, interpolation, policy errors, API response.
- `backend/tests/integration/reorder-service-level.test.js` and `backend/tests/unit/reorder-policy.test.js`: service-level resolution, protection period, default lead time flag, the stored plan, fallbacks, settings API.
