from datetime import date
from hypothesis import given, settings, strategies as st
import numpy as np
import pandas as pd

from app.features import (
    build_forecast_features,
    build_single_step_weekly_features,
    generate_walk_forward_splits,
)
from scripts.forecast_metrics import (
    compute_prediction_bounds,
    evaluate_out_of_sample_coverage,
    evaluate_promotion_decision,
)
from scripts.train_delivery_delay import select_cost_optimal_threshold


@given(
    history=st.lists(
        st.floats(min_value=0.0, max_value=5000.0, allow_nan=False, allow_infinity=False),
        min_size=1,
        max_size=40,
    ),
    offset_days=st.integers(min_value=0, max_value=364),
)
@settings(max_examples=60)
def test_single_step_weekly_features_invariants(history, offset_days):
    ts = pd.Timestamp(date(2026, 1, 5)) + pd.Timedelta(days=offset_days)
    feats = build_single_step_weekly_features(ts, history)

    assert 1.0 <= feats["week_of_year"] <= 53.0
    assert 1.0 <= feats["month"] <= 12.0
    assert feats["lag_1w"] >= 0.0
    assert feats["rolling_std_4w"] >= 0.0
    # Rolling mean is always bounded by [min(history), max(history)]
    assert min(history) - 1e-9 <= feats["rolling_mean_4w"] <= max(history) + 1e-9
    assert min(history) - 1e-9 <= feats["rolling_mean_8w"] <= max(history) + 1e-9


@given(
    pred=st.floats(min_value=0.0, max_value=10000.0, allow_nan=False, allow_infinity=False),
    q10=st.floats(min_value=-5000.0, max_value=0.0, allow_nan=False, allow_infinity=False),
    q90=st.floats(min_value=0.0, max_value=5000.0, allow_nan=False, allow_infinity=False),
    step=st.integers(min_value=1, max_value=12),
)
@settings(max_examples=80)
def test_prediction_interval_bounds_always_ordered_and_non_negative(pred, q10, q90, step):
    scale = float(np.sqrt(step))
    lower_arr, upper_arr = compute_prediction_bounds(
        np.array([pred], dtype=float),
        q10 * scale,
        q90 * scale,
    )
    lower = float(lower_arr[0])
    upper = float(upper_arr[0])

    assert lower >= 0.0
    assert lower <= upper
    assert pred <= upper


@given(
    y_pairs=st.lists(
        st.tuples(
            st.integers(min_value=0, max_value=1),
            st.floats(min_value=0.0, max_value=1.0, allow_nan=False, allow_infinity=False),
        ),
        min_size=10,
        max_size=100,
    ),
    fn_cost=st.floats(min_value=1.0, max_value=10.0, allow_nan=False, allow_infinity=False),
    fp_cost=st.floats(min_value=0.5, max_value=5.0, allow_nan=False, allow_infinity=False),
)
@settings(max_examples=50)
def test_cost_optimal_threshold_selection_minimizes_expected_cost(y_pairs, fn_cost, fp_cost):
    y_val = np.array([y for y, _ in y_pairs], dtype=int)
    val_probs = np.array([p for _, p in y_pairs], dtype=float)

    best_thresh, best_mean_cost = select_cost_optimal_threshold(
        y_val,
        val_probs,
        fn_cost=fn_cost,
        fp_cost=fp_cost,
    )

    assert 0.10 <= best_thresh <= 0.85
    for cand in [round(float(t), 2) for t in np.arange(0.10, 0.86, 0.05)]:
        y_pred = (val_probs >= cand).astype(int)
        fn = float(((y_val == 1) & (y_pred == 0)).sum())
        fp = float(((y_val == 0) & (y_pred == 1)).sum())
        cand_cost = round((fn_cost * fn + fp_cost * fp) / len(y_val), 4)
        assert best_mean_cost <= cand_cost + 1e-9


@given(
    y_true=st.lists(
        st.floats(min_value=0.0, max_value=1000.0, allow_nan=False, allow_infinity=False),
        min_size=8,
        max_size=40,
    ),
    residuals=st.lists(
        st.floats(min_value=-200.0, max_value=200.0, allow_nan=False, allow_infinity=False),
        min_size=5,
        max_size=40,
    ),
)
@settings(max_examples=40)
def test_oos_coverage_and_walk_forward_chronology_invariants(y_true, residuals):
    y_arr = np.array(y_true, dtype=float)
    res = evaluate_out_of_sample_coverage(y_arr, y_arr, np.array(residuals, dtype=float))
    assert res is not None
    assert 0.0 <= res["coverage_80"] <= 1.0

    # Walk-forward folds never overlap train and test weeks chronologically
    weeks = pd.date_range("2025-01-06", periods=40, freq="W-MON")
    panel = pd.DataFrame(
        {
            "StockCode": ["SKU-P"] * len(weeks),
            "week_start": weeks,
            "Quantity": np.linspace(10.0, 50.0, len(weeks)),
        }
    )
    feats = build_forecast_features(panel)
    splits = generate_walk_forward_splits(feats, n_splits=2, test_weeks=4, min_train_weeks=16)
    for train_idx, test_idx in splits:
        assert feats.loc[train_idx, "week_start"].max() < feats.loc[test_idx, "week_start"].min()


def test_promotion_decision_never_promotes_tie_with_baseline():
    folds = [
        {"seasonal_naive": {"wape": 0.25}, "xgboost": {"wape": 0.25}}
        for _ in range(4)
    ]
    mean = {
        "seasonal_naive": {"wape": 0.25},
        "xgboost": {"wape": 0.25},
    }
    decision = evaluate_promotion_decision(folds, mean)
    assert decision["is_baseline"] is True
    assert decision["selected_algorithm"] == "seasonal_naive"
