# ADR-040: Per-Stratum Forecast Policy in the Model Registry

## Status

Accepted (overnight 2, finding G1). Builds on the F9 level normalisation recorded in the demand forecast model card.

## Context

The demand model was trained on the 50 best-selling SKUs and forecasts every SKU. The F9 stratified backtest showed it under-forecasting, and only narrowly beating an 8-week moving average for some kinds of SKU. Which method forecasts best depends on the demand pattern: for intermittent SKUs a moving average beats the model on held-out data. That choice should come from measured data, travel with the model, and be visible in every forecast.

## Decision

1. **Strata at inference.** A SKU's observed weekly series is classified as intermittent (average interval between demand weeks above 1.32, Syntetos-Boylan), or else slow, medium or fast by its mean weekly demand against two cuts. The cuts are the terciles learned on training data before the tuning window (`ml-service/app/forecast_policy.py`).
2. **Policy.** Per stratum, a method: `model`, or a baseline (`seasonal_naive_4w`, `moving_average_8w`, `croston`, `sba`). It is chosen by `ml-service/scripts/forecast_policy_fit.py` (on the backtest in `ml-service/scripts/forecast_backtest.py`) as the lowest held-out WAPE among the model and the baselines (the G1 brief's rule; decision D1 records the selection-bias caveat). Ties go to the model.
3. **Stored in the registry.** The policy (thresholds, method per stratum, and the tuning and held-out metrics it was chosen from) is written into a new `demand_forecast` version: the same estimator plus `forecast_policy` in the artifact, SHA-256 verified, and the full candidate results in the metadata. The version is promoted with the registry's compare-and-swap pointer. Rolling back the pointer rolls back the policy.
4. **Visible.** Every forecast response says `method` (what produced it, or `none` when the history is too short) and `stratum` (`unclassified` without a policy). The backend validates both (`backend/src/integrations/mlContracts.js`). A reorder draft records the method in its notes (`ml_forecast: moving_average_8w@<version>`).
5. **No policy, no change.** An artifact without `forecast_policy` forecasts every SKU with the model, as before.

## Alternatives considered

- **Hard-coded routing** (for example "intermittent SKUs use a moving average"): not data-driven, and it drifts silently from the measurements.
- **Choosing on the tuning window:** no selection bias, but on this data it keeps the model for intermittent SKUs, which then loses to the moving average on held-out data.
- **Calibrating the model's bias away:** measured, and it makes WAPE worse (decision D2).

## Consequences

- A forecast for an intermittent SKU now comes from an 8-week moving average, with no feature contributions.
- The policy is only as good as the one dataset it was measured on; refit it on a tenant's own history before relying on it there.
- The bias target (|bias| ≤ 10% per stratum) is not met. The model card states this.

## Proof

- `ml-service/tests/test_forecast_heldout.py`: the policy is recorded in the registry with the sample's thresholds. On held-out weeks the served forecast's WAPE is no worse than the best baseline in every stratum, and its bias does not regress past what was recorded ([before](../evidence/sde3-code/G1-tests-before.txt), [after](../evidence/sde3-code/G1-tests-after.txt)).
- `ml-service/tests/test_forecast_policy.py`: baselines, classification, and that inference applies the policy and says so.
- `backend/tests/integration/reorder-cold-start.test.js`: the reorder uses the forecast the policy selected and records the method ([before](../evidence/sde3-code/G1-reorder-before.txt), [after](../evidence/sde3-code/G1-reorder-after.txt)).
