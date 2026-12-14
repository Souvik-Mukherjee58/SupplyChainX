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


def test_forecast_metrics_exact_formulas_and_tiebreakers():
    from scripts.forecast_metrics import compute_psi_bins, compute_smape

    assert compute_wape(np.array([0.0, 0.0]), np.array([1.0, 2.0])) == 0.0
    assert compute_wape(np.array([10.0, 30.0]), np.array([15.0, 25.0])) == 0.25
    assert round(compute_smape(np.array([10.0, 10.0]), np.array([10.0, 30.0])), 4) == 50.0

    bins = compute_psi_bins(np.arange(100, dtype=float), n_bins=5)
    assert bins["edges"][0] == float("-inf")
    assert bins["edges"][-1] == float("inf")
    assert len(bins["probs"]) == len(bins["edges"]) - 1
    assert abs(sum(bins["probs"]) - 1.0) < 1e-9

    # Exact 5% improvement & 3-of-4 boundary must promote best among multiple eligible
    folds_multi = [
        {"seasonal_naive": {"wape": 1.00}, "rf": {"wape": 0.90}, "xgb": {"wape": 0.80}},
        {"seasonal_naive": {"wape": 1.00}, "rf": {"wape": 0.90}, "xgb": {"wape": 0.80}},
        {"seasonal_naive": {"wape": 1.00}, "rf": {"wape": 0.90}, "xgb": {"wape": 0.80}},
        {"seasonal_naive": {"wape": 1.00}, "rf": {"wape": 1.10}, "xgb": {"wape": 1.10}},
    ]
    mean_multi = {
        "seasonal_naive": {"wape": 1.00},
        "rf": {"wape": 0.95},  # exact 5.00% improvement
        "xgb": {"wape": 0.875},
    }
    decision = evaluate_promotion_decision(folds_multi, mean_multi)
    assert decision["selected_algorithm"] == "xgb"
    assert decision["is_baseline"] is False
    assert decision["folds_won"] == 3
    assert "beat seasonal_naive" in decision["reason"]

    # Exact 5.00% boundary with rf alone
    folds_rf = [
        {"seasonal_naive": {"wape": 1.00}, "rf": {"wape": 0.90}},
        {"seasonal_naive": {"wape": 1.00}, "rf": {"wape": 0.90}},
        {"seasonal_naive": {"wape": 1.00}, "rf": {"wape": 0.90}},
        {"seasonal_naive": {"wape": 1.00}, "rf": {"wape": 1.10}},
    ]
    d_exact = evaluate_promotion_decision(
        folds_rf, {"seasonal_naive": {"wape": 1.00}, "rf": {"wape": 0.95}}
    )
    assert d_exact["selected_algorithm"] == "rf"
    assert d_exact["relative_wape_improvement"] == 0.05

    # Exact deterministic OOS quantile values & zero baseline fallback
    oos = evaluate_out_of_sample_coverage(
        np.array([10.0, 20.0]),
        np.array([10.0, 20.0]),
        np.array([-10.0, 0.0, 10.0, 20.0, 30.0]),
    )
    assert oos == {"q10": -6.0, "q90": 26.0, "coverage_80": 1.0}
    zero_base = evaluate_promotion_decision(
        [{"seasonal_naive": {"wape": 0.0}, "xgb": {"wape": 0.0}}],
        {"seasonal_naive": {"wape": 0.0}, "xgb": {"wape": 0.0}},
    )
    assert zero_base["is_baseline"] is True
    assert zero_base["relative_wape_improvement"] == 0.0

