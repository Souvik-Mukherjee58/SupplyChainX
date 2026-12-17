# ADR-027: One Definition of ML Feature Arithmetic, Proven Equal in Node and Python

## Status

Accepted

## Context

The backend computes the delivery-delay and inventory-anomaly features at serving time. The ML service's training data comes from `ml-service/scripts/generate_synthetic_datasets.py`. They rounded differently:

- the backend used `Number(x.toFixed(4))`, which rounds half away from zero on the exact binary value;
- the generator used `np.round`, which rounds half to even.

They disagree on exact binary ties, which real inputs reach easily: `1/32 = 0.03125` gives 0.0313 against 0.0312, and a z-score of `-1/32` gives -0.0313 against -0.0312. There was no Python definition of the serving features to test against.

## Decision

1. `ml-service/app/feature_math.py::anomaly_features`, `supplier_on_time_rate`, `carrier_reliability` and `is_peak_month` define the features. `backend/src/integrations/mlFeatureMath.js::anomalyFeatures`, `supplierOnTimeRate`, `carrierReliability` and `isPeakMonth` are the Node definitions. `computeMovementFeatures` and `buildDelayMlInputs` now call those Node functions.
2. Both sides use only correctly rounded IEEE-754 steps, in the same order:
   - explicit left-to-right sums (Python 3.12+ `sum()` on floats is compensated);
   - `d * d` rather than `**`;
   - `sqrt`;
   - rounding as `floor(x * 10000 + 0.5) / 10000` (`ml-service/app/feature_math.py::round4`, `backend/src/integrations/mlFeatureMath.js::round4`).
3. The training generator rounds with `ml-service/app/feature_math.py::round_half_up_array`, the same rule applied element-wise. Existing registry artifacts were not retrained, so the change applies from the next regeneration.
4. `ml-service/scripts/export_feature_parity_fixture.py::build_fixture` writes 250 anomaly cases and 240 delay cases from a fixed seed, with exact positive and negative ties, to `shared/fixtures/ml-feature-parity.json`.

## Proof

- `backend/tests/unit/ml-feature-parity.test.js::"anomaly features agree within 1e-12 on every case, exact rounding ties included"` and `"delay features agree within 1e-12 on every case"`. Run against the old `toFixed` rounding, four negative-tie cases failed ([before](../evidence/phase2/feature-parity-before-fix.txt)); with the fix all pass ([after](../evidence/phase2/feature-parity-after-fix.txt)).
- `ml-service/tests/test_feature_parity.py::test_committed_fixture_equals_a_fresh_export`: the fixture cannot drift from the Python functions.
- `ml-service/tests/test_feature_parity.py::test_training_generator_rounds_like_serving_not_half_even` and `test_array_rounding_equals_scalar_round4` (Hypothesis).

## Consequences

Changing a feature means changing both functions and re-exporting the fixture. The Node test fails until both agree.
