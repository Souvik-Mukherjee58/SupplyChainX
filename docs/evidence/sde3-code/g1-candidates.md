# G1: candidates tried to remove the forecast bias

Data: UCI Online Retail II, cleaned as for training, trailing incomplete week (2011-12-05, data ends 2011-12-09) dropped, 105 weeks. Strata were decided on weeks before the first tuning origin, with 40 SKUs per stratum (seed 42). Each window has 4 origins with 4-week horizons.

- **Tuning window:** origins 2011-04-25, 05-23, 06-20, 07-18.
- **Held-out window:** origins 2011-08-15, 09-12, 10-10, 11-07, the run-up to Christmas.

Pooled WAPE / bias (bias negative = under-forecast), grouped by sampled stratum; the committed report groups by the stratum production assigns at each origin ([G1-summary.md](G1-summary.md)). Produced by scratch scripts during the run; the committed harness (`ml-service/scripts/forecast_backtest.py`) reproduces the model and baseline rows.

## Plain methods

| Stratum      | Window   | Model (served) | 8-week MA      | Seasonal naive | Croston        | SBA            |
| ------------ | -------- | -------------- | -------------- | -------------- | -------------- | -------------- |
| slow         | tuning   | 0.969 / −16.8% | 1.100 / +6.5%  | 1.347 / +7.3%  | 1.229 / +30.6% | 1.191 / +24.0% |
| slow         | held-out | 0.851 / −46.1% | 0.954 / −22.4% | 1.223 / −17.1% | 0.984 / −20.5% | 0.972 / −24.5% |
| medium       | tuning   | 0.804 / −16.4% | 0.954 / +9.4%  | 1.083 / +5.6%  | 0.979 / +15.5% | 0.950 / +9.7%  |
| medium       | held-out | 0.716 / −22.5% | 0.696 / −16.5% | 0.858 / −10.0% | 0.870 / −5.3%  | 0.858 / −10.1% |
| fast         | tuning   | 0.568 / −8.5%  | 0.606 / +8.3%  | 0.764 / +4.4%  | 0.622 / +17.1% | 0.601 / +11.2% |
| fast         | held-out | 0.538 / −21.5% | 0.574 / −13.8% | 0.686 / −9.9%  | 0.569 / −14.1% | 0.565 / −18.4% |
| intermittent | tuning   | 1.187 / −45.3% | 1.211 / −18.5% | 1.376 / −15.9% | 3.139 / +199%  | 3.022 / +184%  |
| intermittent | held-out | 0.748 / −44.6% | 0.722 / −38.4% | 0.833 / −27.8% | 1.017 / −22.2% | 1.012 / −26.1% |

Every method under-forecasts the held-out window: demand rises into the Christmas peak, which none of them models.

## Bias fixes tried (held-out)

| Stratum      | Model, calibrated on tuning | Model, calibrated + week-of-year seasonal adjustment | 8-week MA + seasonal adjustment | Global model (squared error) | Global model (Tweedie) |
| ------------ | --------------------------- | ---------------------------------------------------- | ------------------------------- | ---------------------------- | ---------------------- |
| slow         | 0.864 / −35.2%              | 0.904 / −20.9%                                       | 1.032 / −1.8%                   | 0.922 / −16.6%               | 0.862 / −24.7%         |
| medium       | 0.738 / −7.3%               | 0.792 / +14.0%                                       | 0.741 / +6.0%                   | 0.731 / +9.9%                | 0.736 / +3.1%          |
| fast         | 0.539 / −14.2%              | 0.583 / +5.6%                                        | 0.633 / +9.5%                   | 0.619 / +4.7%                | 0.615 / +5.8%          |
| intermittent | 0.787 / +1.3%               | 0.870 / +25.4%                                       | 0.713 / −21.4%                  | 0.680 / −21.0%               | 0.695 / −36.4%         |

Calibration factors fitted on the tuning window (sum actual / sum forecast): slow 1.20, medium 1.20, fast 1.09, intermittent 1.83. Each raised tuning WAPE (slow 0.969 to 1.042, medium 0.804 to 0.862, fast 0.568 to 0.587, intermittent 1.187 to 1.425).

The seasonal adjustment multiplies a forecast by the ratio of a week-of-year demand index over the forecast weeks to the same index over the 8 weeks before. The index was learned from all SKUs on weeks before the held-out window.

The global model is one XGBoost model for all strata: features are the SKU's lags divided by its 26-week level, intermittency, week of year, horizon step, and last year's same week. It is trained on every SKU with at least 26 weeks of history, on weeks before each window, predicting each of the 4 weeks directly.

## Reading

Among the rows above, a configuration that meets |bias| ≤ 10% in a stratum has WAPE worse than that stratum's best plain baseline in the held-out window:

- medium: global Tweedie, 0.736 vs 0.696;
- fast: calibrated + seasonal, 0.583 vs 0.565;
- intermittent: calibrated, 0.787 vs 0.722;
- slow: 8-week MA + seasonal, 1.032 vs 0.954.

WAPE rewards a median-like forecast and bias a mean-like one. Weekly demand is skewed, so on this data the two targets cannot both be met with these methods.
