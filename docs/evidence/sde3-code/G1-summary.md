# G1 summary: held-out forecast quality per stratum

Sample: `ml-service/tests/fixtures/forecast_strata_v2.json` (40 SKUs per stratum, UCI Online Retail II, complete weeks to 2011-11-28, stratified on weeks before 2011-04-25). Cases are grouped by the stratum production assigns at each origin, using level cuts of 24.1 and 62.2 units a week and an intermittency (ADI) threshold of 1.32.

- **Held-out window:** origins 2011-08-15, 09-12, 10-10, 11-07, with 4-week horizons. This is the only window reported.
- **Tuning window:** the 4 origins before that.

Policy recorded in registry version `v20261224073049`: the **model** for slow, medium and fast SKUs, and the **8-week moving average** for intermittent SKUs.

| Stratum      | Cases | Served before (WAPE / bias) | Served after (WAPE / bias) | Best baseline (WAPE / bias) | WAPE ≤ best baseline | \|bias\| ≤ 10% |
| ------------ | ----- | --------------------------- | -------------------------- | --------------------------- | -------------------- | -------------- |
| slow         | 143   | 0.828 / −49.4%              | 0.828 / −49.4%             | SBA 0.896 / −35.5%          | yes                  | **no**         |
| medium       | 147   | 0.702 / −23.8%              | 0.702 / −23.8%             | 8-week MA 0.725 / −14.0%    | yes                  | **no**         |
| fast         | 143   | 0.539 / −21.2%              | 0.539 / −21.2%             | SBA 0.568 / −19.1%          | yes                  | **no**         |
| intermittent | 207   | 0.805 / −39.1%              | 0.739 / −37.1%             | 8-week MA 0.739 / −37.1%    | yes                  | **no**         |

Full numbers (every method, both windows): [before](G1-before.json), [after](G1-after.json). Everything tried to remove the bias, and why none was adopted: [g1-candidates.md](g1-candidates.md).

**Outcome:** the WAPE acceptance is met in every stratum. The bias acceptance is not met in any. Every candidate tried that brings bias within 10% made WAPE worse than the best baseline, which the brief rules out (decisions D2).
