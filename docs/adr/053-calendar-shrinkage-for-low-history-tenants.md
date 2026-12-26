# ADR-053: The learned calendar is shrunk toward zero for tenants with under 26 weeks of history

## Status

Accepted (overnight 7, E3).

## Context

The demand model was trained on UCI Online Retail II and has two calendar features, `week_of_year` and `month`. For ISO week 52, `week_of_year` alone moved a product selling 3 a week (7 weeks of history) to a forecast of 0.01: that retailer's Christmas shutdown, applied to every tenant whatever its own pattern. A tenant with a few weeks of history cannot have shown, or refuted, a calendar pattern of its own.

## Decision

Each model step's prediction is blended between the model's own prediction and a calendar-neutral one:

`prediction = neutral + w × (model − neutral)`

- **Neutral** is the same feature row predicted once for every ISO week 1–52 of the target year (each with that week's month) and averaged: the forecast with the calendar's effect averaged out, the other features unchanged.
- **w** depends only on the tenant's own history length H (weeks): `w = min(1, H / 26)`. Below 26 weeks the calendar's effect is shrunk in proportion; from 26 weeks it applies in full, as before.
- The feature contributions shown for step 1 scale the calendar features' contributions by the same `w`.
- The policy (`start_weeks`, `full_weeks`) can be overridden per artifact (`calendar_shrinkage`), which is how the evaluation compares candidates; the registered artifact is unchanged.

## How the ramp was chosen

`ml-service/scripts/calendar_eval.py` runs the served path on the committed G1 sample with each candidate. The choice used the **tuning window only**, with the brief's acceptance rule applied to it: no stratum's WAPE worse than before, and pooled bias no worse. Among candidates passing that, the one with the lowest tuning WAPE on the low-history view was taken.

| Candidate (start → full weeks) | Tuning WAPE (slow / medium / fast / intermittent) | Tuning pooled bias | Passes |
| ------------------------------ | ------------------------------------------------- | -----------------: | ------ |
| none (before)                  | 0.9649 / 0.7967 / 0.5720 / 1.2059                 |            −0.1047 | —      |
| 0 → 52                         | 0.9637 / 0.7964 / **0.5722** / 1.2059             |        **−0.1059** | no     |
| 8 → 52                         | 0.9634 / 0.7958 / **0.5722** / 1.2059             |        **−0.1062** | no     |
| 0 → 39                         | 0.9643 / 0.7961 / 0.5720 / 1.2059                 |        **−0.1051** | no     |
| 0 → 26                         | 0.9649 / 0.7967 / 0.5720 / 1.2059                 |            −0.1047 | yes    |
| drop below 26                  | 0.9649 / 0.7967 / 0.5720 / 1.2059                 |            −0.1047 | yes    |

Of the two that pass, 0 → 26 had the lower tuning WAPE on truncated histories at every length (4, 7, 12 and 20 weeks: 0.6453, 0.6367, 0.6351, 0.6254 against 0.6455, 0.6379, 0.6370, 0.6269), so it was taken. Held-out numbers were computed afterwards and not used to choose.

## Consequences

- **Held-out (the acceptance window):** WAPE and bias are identical to before in every stratum and pooled (0.5927 / −0.2434), because every backtest series has at least 26 weeks of history.
- **The week-52 case:** 7 weeks at 3 a week now forecasts 1.67 and 1.78 for the two weeks (total 3.45) instead of 0.01 and 0.
- **Cost on UCI's own SKUs:** for them the learned calendar is the true one, so removing part of it makes short-history forecasts worse: held-out WAPE with histories cut to 7 weeks goes from 0.6002 to 0.6098, and for December 2010 weeks 50–53 from 0.6949 to 1.6963 (forecasts no longer drop for the shutdown). That is the trade this ADR makes: a tenant whose calendar is unknown is not given another company's.
- **Limit:** the model has no own-seasonality feature (no 52-week lag). From 26 weeks on, every series gets UCI's calendar in full, including a tenant whose own 60-week history shows no December dip. Fixing that needs a feature or retraining (open item).
- **Cost:** a shrunk step makes one extra 52-row prediction; series with 26 weeks or more take the old path.
