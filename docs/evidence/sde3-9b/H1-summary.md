# H1: reorder policy, held-out simulation

**Data:** UCI Online Retail II (CC BY 4.0), complete weeks.

**Held-out set:** 240 SKUs that neither the G1 point-forecast policy nor the H1 quantile policy was fitted on (`ml-service/tests/fixtures/reorder_eval_skus.json`). They are grouped by the stratum production assigns them at the start of the window: 58 slow, 59 medium, 57 fast, 66 intermittent. The window is weeks 79 to 104 (June to November 2011), after the calibration data ends.

**Simulation:** weekly review, order up to S, lead times of 1, 2 and 4 weeks, backorders. The first lead time plus one week is warm-up. Code: `ml-service/scripts/reorder_simulation.py` and `reorder_evaluation.py`.

**Measures:**

- **Cycle service:** share of weeks with no stockout; the 95% target applies to this.
- **Fill rate:** share of demand met from stock.
- **Avg stock:** mean on-hand units.

**Raw results:** [before](H1-before.json) ([table](H1-before.md)), [after](H1-after.json) ([table](H1-after.md)).

## Summary (target 95% cycle service)

| Stratum      | Old rule: service / fill / stock | H1 quantile: service / fill / stock | Simple rule at the same service: z / stock | H1 vs simple-rule stock |
| ------------ | -------------------------------- | ----------------------------------- | ------------------------------------------ | ----------------------- |
| slow         | 59.7% / 29.5% / 9.0              | **92.1%** / 69.6% / 81.1            | 1.655 / 78.7                               | +3.0%                   |
| medium       | 43.3% / 22.8% / 19.8             | **93.1%** / 79.1% / 177.6           | 1.721 / 180.8                              | −1.8%                   |
| fast         | 23.7% / 18.7% / 29.4             | **93.7%** / 92.2% / 510.5           | 1.635 / 508.2                              | +0.5%                   |
| intermittent | 77.7% / 10.7% / 9.4              | **95.5%** / 77.8% / 117.9           | 2.098 / 113.9                              | +3.5%                   |

- **Old rule:** point forecast over the lead time plus the default safety stock of 5 units.
- **H1 quantile:** normal for slow, medium and fast SKUs; Markov bootstrap for intermittent SKUs (stratum decided at each review).
- **Simple rule at the same service:** mean + z·sd of lead-time demand, with z found by bisection **on these same held-out weeks** until the rule reaches the H1 policy's service. It is therefore an oracle-tuned comparison.

## Acceptance

- **Service within 3 points of 95% in every stratum: met.** Slow is closest to the edge, at 92.1%.
- **Stock no more than the simple rule at the same service: met for medium only.** Slow holds 3.0% more, fast 0.5% and intermittent 3.5%.

For slow, medium and fast SKUs the policy _is_ the simple rule with z = 1.645, chosen on calibration data. The gap to the oracle-tuned version is therefore the difference between a z chosen in advance and one chosen with hindsight. Part of the slow-stratum gap comes from SKUs that become intermittent at a later review and switch to the bootstrap. The Markov bootstrap holds 3.5% more stock than the normal rule needs for the same service on intermittent SKUs. It models zero weeks, as the brief asks, but on this data that does not make it cheaper.

## How the methods were chosen (calibration only)

These results come from the 160 G1 fit SKUs, weeks 53 to 78. "Stock vs normal" is the method's stock divided by the normal rule's stock at the same service.

| Method           | slow: service / stock vs normal | medium            | fast          | intermittent  |
| ---------------- | ------------------------------- | ----------------- | ------------- | ------------- |
| forecast_error   | 97.9% / 0.989                   | 98.2% / **0.672** | 97.7% / 1.037 | 99.3% / 1.108 |
| markov_bootstrap | 97.7% / 0.996                   | 97.0% / 1.105     | 98.0% / 0.997 | 97.2% / 1.238 |
| normal           | 97.1% / 1.014                   | 96.2% / 1.013     | 97.3% / 1.001 | 96.9% / 1.008 |

The rule, fixed before the held-out run:

1. Drop methods more than 3 points from 95%.
2. Intermittent SKUs use a method that models zero weeks.
3. Elsewhere a method must beat the normal rule by more than 5% to replace it.

`forecast_error` would have saved a third of medium-SKU stock, but at 98.2% it is outside the tolerance, so it was dropped. Calibration weeks were calmer than the held-out weeks: every method over-covered there. The full selection results are stored in the registry version's metadata (`v20261224132417`, `lead_time_quantile.selection_results`).
