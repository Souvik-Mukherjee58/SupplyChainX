# Demand forecast: learned calendar and low-history tenants (overnight 7, E3)

The model's calendar features (`week_of_year`, `month`) were learned from one retailer (UCI Online Retail II). For a series with less than 26 weeks of its own history, their effect is shrunk toward zero: `prediction = neutral + min(1, H/26) × (model − neutral)`, where the neutral prediction averages the calendar out (ADR-053, `app/calendar_shrinkage.py`).

## Before and after (committed G1 sample, served path)

Measured with `python -m scripts.calendar_eval` (evidence: `docs/evidence/overnight-7/E3-before.json`, `E3-candidates.json`). WAPE / bias, pooled over SKUs and origins.

**Held-out window (last 4 origins), per stratum: unchanged.**

| Stratum | Before | After |
| --- | --- | --- |
| slow | 0.8283 / −0.4940 | 0.8283 / −0.4940 |
| medium | 0.7018 / −0.2381 | 0.7018 / −0.2381 |
| fast | 0.5387 / −0.2124 | 0.5387 / −0.2124 |
| intermittent | 0.7385 / −0.3708 | 0.7385 / −0.3708 |
| all | 0.5927 / −0.2434 | 0.5927 / −0.2434 |

**Weeks 50–53 (December 2010; the held-out window has none), full histories: unchanged** at 0.8233 / 0.0184.

**Low history: histories cut to their last N weeks (all strata pooled).**

| History | Held-out before | Held-out after | Weeks 50–53 before | Weeks 50–53 after |
| --- | --- | --- | --- | --- |
| 4 weeks | 0.6067 / −0.2584 | 0.6152 / −0.3130 | 0.7967 / 0.0736 | 2.1480 / 1.8482 |
| 7 weeks | 0.6002 / −0.2914 | 0.6098 / −0.3415 | 0.6949 / −0.0693 | 1.6963 / 1.3242 |
| 12 weeks | 0.5965 / −0.3205 | 0.6039 / −0.3565 | 0.6911 / −0.1100 | 1.3424 / 0.8819 |
| 20 weeks | 0.6005 / −0.3028 | 0.6019 / −0.3191 | 0.7730 / −0.0528 | 0.9871 / 0.3269 |

On this sample the low-history rows get worse: these are UCI's own SKUs, for which UCI's calendar is correct (its December shutdown is real for them). The change is for tenants whose calendar is not UCI's, which this dataset cannot measure. A product selling 3 a week with 7 weeks of history now forecasts about 1.7 a week for week 52 instead of 0.01.

## Limits

- From 26 weeks of history the learned calendar applies in full, whether or not the tenant's own history shows it: the model has no own-seasonality (52-week lag) feature.
- The 26-week ramp was chosen on the tuning window; ramps to 39 or 52 weeks worsened tuning bias or fast-stratum WAPE.
