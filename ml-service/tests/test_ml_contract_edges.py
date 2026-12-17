"""Boundary contracts in the ML feature and model code that the mutation run showed were unasserted."""

from datetime import date, timedelta

import numpy as np
import pandas as pd
import pytest

from app.exceptions import DetectorNotFittedError, InsufficientWalkForwardDataError
from app.feature_math import anomaly_features, supplier_on_time_rate
from app.features import (
    build_forecast_features,
    build_single_step_weekly_features,
    build_weekly_panel,
    generate_walk_forward_splits,
    select_eligible_skus,
)
from app.features_v2 import (
    ANOMALY_FEATURE_COLUMNS,
    DELAY_FEATURE_COLUMNS,
    anomaly_payload_to_vector,
    delay_payload_to_vector,
)
from app.models.robust_zscore import RobustZScoreAnomalyDetector
from app.models.seasonal_naive import SeasonalNaiveRegressor

MONDAY = date(2024, 1, 1)


def _tx(sku: str, week: int, qty: float, weekday: int = 2) -> dict[str, object]:
    return {
        "StockCode": sku,
        "InvoiceDate": pd.Timestamp(MONDAY + timedelta(weeks=week, days=weekday)),
        "Quantity": qty,
    }


def _panel(values: dict[str, list[float]]) -> pd.DataFrame:
    frames = [
        pd.DataFrame(
            {
                "StockCode": sku,
                "week_start": pd.date_range(pd.Timestamp(MONDAY), periods=len(q), freq="W-MON"),
                "Quantity": q,
            }
        )
        for sku, q in values.items()
    ]
    return pd.concat(frames, ignore_index=True)


# --- features_v2 -------------------------------------------------------------------------------


def test_payload_vectors_follow_the_column_order_as_float64() -> None:
    delay = {col: i + 1 for i, col in enumerate(DELAY_FEATURE_COLUMNS)}
    vec = delay_payload_to_vector(delay)
    assert vec.shape == (1, len(DELAY_FEATURE_COLUMNS))
    assert vec.dtype == np.float64
    assert vec.tolist() == [[float(i + 1) for i in range(len(DELAY_FEATURE_COLUMNS))]]

    anomaly = {col: str(i * 2) for i, col in enumerate(ANOMALY_FEATURE_COLUMNS)}
    avec = anomaly_payload_to_vector(anomaly)
    assert avec.dtype == np.float64
    assert avec.tolist() == [[float(i * 2) for i in range(len(ANOMALY_FEATURE_COLUMNS))]]


# --- select_eligible_skus / build_weekly_panel --------------------------------------------------


def test_transactions_in_one_week_count_as_one_active_week() -> None:
    rows = [_tx("A", 0, 3, weekday=0), _tx("A", 0, 3, weekday=4), _tx("A", 1, 3)]
    skus, _ = select_eligible_skus(
        pd.DataFrame(rows), min_active_weeks=2, min_span_weeks=1, min_mean_weekly_qty=0
    )
    assert skus == ["A"]
    with pytest.raises(Exception):
        select_eligible_skus(
            pd.DataFrame(rows), min_active_weeks=3, min_span_weeks=1, min_mean_weekly_qty=0
        )


def test_a_week_that_nets_to_zero_is_not_active() -> None:
    rows = [_tx("A", 0, 5), _tx("A", 0, -5), _tx("A", 1, 5)]
    with pytest.raises(Exception):
        select_eligible_skus(
            pd.DataFrame(rows), min_active_weeks=2, min_span_weeks=1, min_mean_weekly_qty=0
        )


def test_a_single_week_history_spans_one_week() -> None:
    rows = [_tx("A", 0, 4)]
    skus, report = select_eligible_skus(
        pd.DataFrame(rows), min_active_weeks=1, min_span_weeks=1, min_mean_weekly_qty=4.0
    )
    assert skus == ["A"]
    assert report["selection_window_weeks"] == 1


def test_default_top_n_is_50() -> None:
    rows = [_tx(f"S{i:02d}", w, 100 + i) for i in range(51) for w in range(2)]
    skus, report = select_eligible_skus(
        pd.DataFrame(rows), min_active_weeks=1, min_span_weeks=1, min_mean_weekly_qty=0
    )
    assert len(skus) == 50
    assert report["eligible_skus"] == 51
    assert "S00" not in skus  # the smallest total is the one left out


def test_panel_forwards_top_n_and_the_mean_threshold() -> None:
    rows = [_tx("A", w, 9) for w in range(4)] + [_tx("B", w, 2) for w in range(4)]
    df = pd.DataFrame(rows)
    common = {"min_active_weeks": 1, "min_span_weeks": 1, "holdout_weeks": 10}
    panel, _ = build_weekly_panel(df, top_n_skus=1, min_mean_weekly_qty=0, **common)
    assert panel["StockCode"].unique().tolist() == ["A"]
    panel2, _ = build_weekly_panel(df, top_n_skus=5, min_mean_weekly_qty=3.0, **common)
    assert panel2["StockCode"].unique().tolist() == ["A"]
    panel3, _ = build_weekly_panel(df, top_n_skus=5, min_mean_weekly_qty=0, **common)
    assert sorted(panel3["StockCode"].unique().tolist()) == ["A", "B"]


def test_panel_default_holdout_is_16_weeks() -> None:
    rows = [_tx("A", w, 5) for w in range(20)]
    _, report = build_weekly_panel(
        pd.DataFrame(rows), min_active_weeks=1, min_span_weeks=1, min_mean_weekly_qty=0
    )
    assert report["selection_cutoff_week"] == (MONDAY + timedelta(weeks=4)).isoformat()


def test_panel_columns_and_dtypes_are_exact() -> None:
    rows = [_tx("A", 0, 3), _tx("A", 2, 4), _tx("B", 1, 1)]
    panel, _ = build_weekly_panel(pd.DataFrame(rows), selected_skus=["B", "A"])
    assert panel.columns.tolist() == ["StockCode", "week_start", "Quantity"]
    assert panel["Quantity"].dtype == np.float64
    assert panel.index.tolist() == list(range(6))


# --- build_forecast_features ---------------------------------------------------------------------


def test_forecast_feature_frame_has_no_extra_index_column_and_float_calendar() -> None:
    feats = build_forecast_features(_panel({"A": [float(i) for i in range(1, 11)]}))
    assert "index" not in feats.columns
    assert feats.index.tolist() == [0, 1]
    assert feats["week_of_year"].dtype == np.float64
    assert feats["month"].dtype == np.float64


def test_eight_week_mean_uses_exactly_eight_weeks() -> None:
    feats = build_forecast_features(_panel({"A": [float(i) for i in range(1, 11)]}))
    assert feats["rolling_mean_8w"].tolist() == [4.5, 5.5]  # mean(1..8), mean(2..9)
    assert feats["rolling_mean_4w"].tolist() == [6.5, 7.5]


def test_walk_forward_error_names_the_counts() -> None:
    feats = _panel({"A": [1.0] * 5})
    with pytest.raises(InsufficientWalkForwardDataError) as exc:
        generate_walk_forward_splits(feats, n_splits=3, test_weeks=2, min_train_weeks=4)
    assert str(exc.value) == "Not enough unique weeks (5) for 3 walk-forward folds of 2w"


def test_single_week_history_falls_back_to_its_own_value() -> None:
    f = build_single_step_weekly_features(date(2026, 1, 5), [5.0])
    assert f["lag_1w"] == 5.0
    assert f["lag_2w"] == 5.0
    assert f["lag_8w"] == 5.0


# --- models --------------------------------------------------------------------------------------


def test_detector_needs_both_medians_and_mads() -> None:
    only_medians = RobustZScoreAnomalyDetector()
    only_medians.medians_ = np.array([0.0])
    with pytest.raises(DetectorNotFittedError):
        only_medians.modified_z_scores(np.array([[1.0]]))
    only_mads = RobustZScoreAnomalyDetector()
    only_mads.mads_ = np.array([1.0])
    with pytest.raises(DetectorNotFittedError):
        only_mads.modified_z_scores(np.array([[1.0]]))


def test_detector_keeps_a_small_scaled_std_below_one() -> None:
    det = RobustZScoreAnomalyDetector().fit(np.array([[0.0], [0.0], [0.0], [1.0]]))
    assert det.mads_ is not None
    assert det.mads_[0] == pytest.approx(np.std([0.0, 0.0, 0.0, 1.0]) * 0.6745)
    assert det.mads_[0] < 1.0


def test_detector_coerces_numeric_input_to_float() -> None:
    det = RobustZScoreAnomalyDetector(threshold=2.0).fit([["1"], ["2"], ["3"], ["4"], ["5"]])
    assert det.medians_ is not None and det.medians_.dtype == np.float64
    scores = det.modified_z_scores([["6"]])
    assert scores.dtype == np.float64
    assert scores.tolist() == pytest.approx([2.0235])
    assert det.decision_function([["3"]]).dtype == np.float64
    assert det.predict([["9"]]).tolist() == [-1]


def test_seasonal_naive_single_target_mean_and_string_input() -> None:
    model = SeasonalNaiveRegressor(lag_col_index=0).fit(np.zeros((1, 1)), ["4"])
    assert model.fallback_mean_ == 4.0
    assert model.predict([["nan"], ["2"]]).tolist() == [4.0, 2.0]


# --- feature_math --------------------------------------------------------------------------------


def test_history_mean_is_floored_at_one_not_more() -> None:
    f = anomaly_features(
        movement_type="issue",
        quantity_delta=-3,
        unit_cost_paise=None,
        created_at_ms=0,
        product_unit_cost_paise=100,
        reorder_point=None,
        prior_quantity_deltas=[1, 1, 2],
    )
    assert f["qtyToAvgRatio"] == pytest.approx(round(3 / (4 / 3), 4), abs=1e-4)


def test_zero_adjustment_is_not_negative_and_one_delivery_is_history() -> None:
    f = anomaly_features(
        movement_type="adjustment",
        quantity_delta=0,
        unit_cost_paise=None,
        created_at_ms=0,
        product_unit_cost_paise=100,
        reorder_point=None,
        prior_quantity_deltas=[],
    )
    assert f["isNegativeAdjustment"] == 0
    assert supplier_on_time_rate(1, 1) == 1.0
    assert supplier_on_time_rate(0, 1) == 0.0
