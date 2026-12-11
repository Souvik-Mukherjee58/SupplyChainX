import numpy as np

from scripts.train_forecast import (
    compute_prediction_bounds,
    compute_wape,
    evaluate_out_of_sample_coverage,
    evaluate_promotion_decision,
)


def test_promotion_rule_promotes_ml_only_when_beating_wape_by_5pct_and_3_of_4_folds():
    fold_metrics = [
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.34}, "random_forest": {"wape": 0.39}},
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.35}, "random_forest": {"wape": 0.41}},
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.36}, "random_forest": {"wape": 0.38}},
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.41}, "random_forest": {"wape": 0.42}},
    ]
    mean_metrics = {
        "seasonal_naive": {"wape": 0.40},
        "xgboost": {"wape": 0.365},
        "random_forest": {"wape": 0.40},
    }
    decision = evaluate_promotion_decision(fold_metrics, mean_metrics)
    assert decision["selected_algorithm"] == "xgboost"
    assert decision["is_baseline"] is False
    assert decision["folds_won"] == 3


def test_promotion_rule_falls_back_to_baseline_when_improvement_lt_5pct_or_lt_3_folds():
    folds_small_gain = [
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.384}} for _ in range(4)
    ]
    mean_small_gain = {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.384}}
    d1 = evaluate_promotion_decision(folds_small_gain, mean_small_gain)
    assert d1["selected_algorithm"] == "seasonal_naive"
    assert d1["is_baseline"] is True

    folds_inconsistent = [
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.20}},
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.25}},
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.45}},
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.45}},
    ]
    mean_inconsistent = {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.3375}}
    d2 = evaluate_promotion_decision(folds_inconsistent, mean_inconsistent)
    assert d2["selected_algorithm"] == "seasonal_naive"
    assert d2["is_baseline"] is True


def test_prediction_bounds_clip_lower_at_zero():
    preds = np.array([5.0, 20.0, 100.0])
    lower, upper = compute_prediction_bounds(preds, q10=-15.0, q90=10.0)
    assert lower.tolist() == [0.0, 5.0, 85.0]
    assert upper.tolist() == [15.0, 30.0, 110.0]


def test_out_of_sample_coverage_uses_only_prior_residuals():
    rng = np.random.default_rng(42)
    # Fold 1 has no prior residuals -> returns None
    assert evaluate_out_of_sample_coverage(np.array([10.0]), np.array([10.0]), np.array([])) is None

    # Prior folds < k residuals
    prior_residuals = rng.normal(0, 10, size=400)
    # Test fold k has slightly larger variance -> coverage is genuinely out-of-sample (not tautological 0.80)
    y_test = np.maximum(0.0, 100.0 + rng.normal(0, 10, size=300))
    y_pred = np.full(300, 100.0)
    res = evaluate_out_of_sample_coverage(y_test, y_pred, prior_residuals)
    assert res is not None
    assert 0.70 <= res["coverage_80"] <= 0.90
    assert compute_wape(y_test, y_pred) > 0
