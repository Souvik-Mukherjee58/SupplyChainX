import numpy as np

from scripts.train_forecast import compute_interval_stats, compute_wape, evaluate_promotion_decision


def test_promotion_rule_promotes_ml_only_when_beating_wape_by_5pct_and_3_of_4_folds():
    fold_metrics = [
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.34}, "random_forest": {"wape": 0.39}},
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.35}, "random_forest": {"wape": 0.41}},
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.36}, "random_forest": {"wape": 0.38}},
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.41}, "random_forest": {"wape": 0.42}},
    ]
    mean_metrics = {
        "seasonal_naive": {"wape": 0.40},
        "xgboost": {"wape": 0.365},  # 8.75% better and won 3/4 folds
        "random_forest": {"wape": 0.40},
    }
    decision = evaluate_promotion_decision(fold_metrics, mean_metrics)
    assert decision["selected_algorithm"] == "xgboost"
    assert decision["is_baseline"] is False
    assert decision["folds_won"] == 3


def test_promotion_rule_falls_back_to_baseline_when_improvement_lt_5pct_or_lt_3_folds():
    # Case 1: Only 4% better on mean WAPE even though 4/4 folds won -> fallback to baseline
    folds_small_gain = [
        {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.384}} for _ in range(4)
    ]
    mean_small_gain = {"seasonal_naive": {"wape": 0.40}, "xgboost": {"wape": 0.384}}
    d1 = evaluate_promotion_decision(folds_small_gain, mean_small_gain)
    assert d1["selected_algorithm"] == "seasonal_naive"
    assert d1["is_baseline"] is True

    # Case 2: >= 5% better on mean WAPE but won only 2/4 folds -> fallback to baseline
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


def test_compute_wape_and_empirical_interval_coverage():
    rng = np.random.default_rng(42)
    y_true = np.maximum(1.0, rng.normal(100, 15, size=500))
    y_pred = np.full(500, 100.0)
    wape = compute_wape(y_true, y_pred)
    assert 0.05 < wape < 0.25

    iv = compute_interval_stats(y_true, y_pred)
    assert iv["q10"] < 0 < iv["q90"]
    assert 0.75 <= iv["empirical_coverage_80"] <= 0.85

