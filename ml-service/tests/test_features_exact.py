"""Exact-value tests for app/features.py on hand-built frames, so every threshold, lag and window is pinned."""

from datetime import date, timedelta

import numpy as np
import pandas as pd
import pytest

from app.exceptions import (
    EmptySkuHistoryError,
    InsufficientSkuHistoryError,
    InsufficientWalkForwardDataError,
)
from app.features import (
    FEATURE_COLUMNS,
    build_forecast_features,
    build_single_step_weekly_features,
    build_weekly_panel,
    generate_walk_forward_splits,
    select_eligible_skus,
)

MONDAY = date(2024, 1, 1)


def _rows(sku: str, weekly: list[float], start_week: int = 0) -> list[dict[str, object]]:
    """One Wednesday transaction per week, so week_start normalises back to the Monday."""
    return [
        {
            "StockCode": sku,
            "InvoiceDate": pd.Timestamp(MONDAY + timedelta(weeks=start_week + i, days=2, hours=15)),
            "Quantity": q,
        }
        for i, q in enumerate(weekly)
        if q != 0
    ]


def _frame(*parts: list[dict[str, object]]) -> pd.DataFrame:
    return pd.DataFrame([row for part in parts for row in part])


def test_select_ranks_by_total_and_reports_counts() -> None:
    df = _frame(_rows("A", [5] * 4), _rows("B", [9] * 4), _rows("C", [1, 0, 0, 1]))
    skus, report = select_eligible_skus(
        df, min_active_weeks=3, min_span_weeks=4, min_mean_weekly_qty=2.0
    )
    assert skus == ["B", "A"]
    assert report == {
        "candidate_skus": 3,
        "eligible_skus": 2,
        "selected_skus": 2,
        "selection_window_weeks": 4,
    }


def test_select_thresholds_are_inclusive() -> None:
    df = _frame(_rows("A", [2, 2, 2, 2]))  # 4 active weeks, span 4, mean 2.0
    skus, _ = select_eligible_skus(df, min_active_weeks=4, min_span_weeks=4, min_mean_weekly_qty=2.0)
    assert skus == ["A"]
    for kwargs in (
        {"min_active_weeks": 5, "min_span_weeks": 4, "min_mean_weekly_qty": 2.0},
        {"min_active_weeks": 4, "min_span_weeks": 5, "min_mean_weekly_qty": 2.0},
        {"min_active_weeks": 4, "min_span_weeks": 4, "min_mean_weekly_qty": 2.01},
    ):
        with pytest.raises(InsufficientSkuHistoryError):
            select_eligible_skus(df, **kwargs)


def test_select_counts_only_positive_weeks_and_divides_by_the_global_span() -> None:
    # A sells in weeks 0 and 7 only (span 8, 2 active weeks); B spans all 8 weeks.
    df = _frame(_rows("A", [8, 0, 0, 0, 0, 0, 0, 8]), _rows("B", [1] * 8), _rows("R", [-3], 3))
    skus, report = select_eligible_skus(
        df, min_active_weeks=2, min_span_weeks=8, min_mean_weekly_qty=1.0
    )
    assert skus == ["A", "B"]  # A total 16 > B total 8; mean A = 16 / 8 = 2.0
    assert report["selection_window_weeks"] == 8
    with pytest.raises(InsufficientSkuHistoryError):
        select_eligible_skus(df, min_active_weeks=3, min_span_weeks=8, min_mean_weekly_qty=2.01)


def test_select_cutoff_is_strictly_before_and_top_n_truncates() -> None:
    df = _frame(_rows("A", [5] * 6), _rows("B", [0, 0, 0, 0, 0, 50]))
    cutoff = pd.Timestamp(MONDAY + timedelta(weeks=5))
    skus, report = select_eligible_skus(
        df, selection_cutoff_week=cutoff, min_active_weeks=1, min_span_weeks=1, min_mean_weekly_qty=0
    )
    assert skus == ["A"]  # B's only sale is in the cutoff week itself
    assert report["candidate_skus"] == 1
    skus_all, _ = select_eligible_skus(
        df, top_n_skus=1, min_active_weeks=1, min_span_weeks=1, min_mean_weekly_qty=0
    )
    assert skus_all == ["B"]


def test_select_rejects_empty_history() -> None:
    df = _frame(_rows("A", [5, 5]))
    with pytest.raises(EmptySkuHistoryError):
        select_eligible_skus(df, selection_cutoff_week=pd.Timestamp(MONDAY))


def test_panel_with_given_skus_zero_fills_and_reports() -> None:
    df = _frame(_rows("A", [3, 0, 4]), _rows("B", [0, 7, 0]), _rows("Z", [1, 1, 1]))
    panel, report = build_weekly_panel(df, selected_skus=["B", "A"])
    assert panel["StockCode"].tolist() == ["A"] * 3 + ["B"] * 3
    assert panel["Quantity"].tolist() == [3.0, 0.0, 4.0, 0.0, 7.0, 0.0]
    assert panel["week_start"].iloc[0] == pd.Timestamp(MONDAY)
    assert report == {
        "candidate_skus": 3,
        "eligible_skus": 2,
        "selected_skus": 2,
        "selection_window_weeks": 3,
        "total_weeks": 3,
        "selection_cutoff_week": None,
    }


def test_panel_derives_the_selection_cutoff_from_the_holdout() -> None:
    df = _frame(_rows("A", [5] * 6), _rows("B", [0, 0, 0, 0, 40, 40]))
    panel, report = build_weekly_panel(
        df, holdout_weeks=2, min_active_weeks=1, min_span_weeks=1, min_mean_weekly_qty=0
    )
    # all_weeks[-2] is week 4: B's sales (weeks 4-5) are after selection, so only A is chosen.
    assert report["selection_cutoff_week"] == (MONDAY + timedelta(weeks=4)).isoformat()
    assert sorted(panel["StockCode"].unique().tolist()) == ["A"]
    assert report["total_weeks"] == 6


def test_panel_keeps_no_cutoff_when_history_is_not_longer_than_the_holdout() -> None:
    df = _frame(_rows("A", [5] * 4))
    _, report = build_weekly_panel(
        df, holdout_weeks=4, min_active_weeks=1, min_span_weeks=1, min_mean_weekly_qty=0
    )
    assert report["selection_cutoff_week"] is None
    _, explicit = build_weekly_panel(
        df,
        selection_cutoff_week=pd.Timestamp(MONDAY + timedelta(weeks=3)),
        min_active_weeks=1,
        min_span_weeks=1,
        min_mean_weekly_qty=0,
    )
    assert explicit["selection_cutoff_week"] == (MONDAY + timedelta(weeks=3)).isoformat()


def _panel(values: dict[str, list[float]]) -> pd.DataFrame:
    frames = []
    for sku, qty in values.items():
        frames.append(
            pd.DataFrame(
                {
                    "StockCode": sku,
                    "week_start": pd.date_range(pd.Timestamp(MONDAY), periods=len(qty), freq="W-MON"),
                    "Quantity": qty,
                }
            )
        )
    return pd.concat(frames, ignore_index=True)


def test_forecast_features_are_exact_causal_lags_and_windows() -> None:
    ramp = [float(i) for i in range(1, 11)]  # 1..10
    feats = build_forecast_features(_panel({"A": ramp}))
    assert len(feats) == 2  # rows with a full 8-week history: weeks 9 and 10
    first = feats.iloc[0]
    assert first["Quantity"] == 9.0
    assert first[["lag_1w", "lag_2w", "lag_4w", "lag_8w"]].tolist() == [8.0, 7.0, 5.0, 1.0]
    assert first["rolling_mean_4w"] == 6.5  # mean(5, 6, 7, 8)
    assert first["rolling_std_4w"] == pytest.approx(np.std([5, 6, 7, 8]))
    assert first["rolling_mean_8w"] == 4.5  # mean(1..8)
    assert first["week_of_year"] == float(pd.Timestamp(MONDAY + timedelta(weeks=8)).isocalendar().week)
    assert first["month"] == 2.0
    assert list(FEATURE_COLUMNS) == [
        "week_of_year",
        "month",
        "lag_1w",
        "lag_2w",
        "lag_4w",
        "lag_8w",
        "rolling_mean_4w",
        "rolling_std_4w",
        "rolling_mean_8w",
    ]


def test_forecast_features_never_leak_across_skus() -> None:
    feats = build_forecast_features(_panel({"B": [100.0] * 9, "A": [1.0] * 9}))
    assert feats["StockCode"].tolist() == ["A", "B"]
    assert feats.set_index("StockCode")["lag_8w"].to_dict() == {"A": 1.0, "B": 100.0}
    assert feats.set_index("StockCode")["rolling_std_4w"].to_dict() == {"A": 0.0, "B": 0.0}


def test_walk_forward_folds_are_exact_expanding_windows() -> None:
    feats = _panel({"A": [1.0] * 10})
    splits = generate_walk_forward_splits(feats, n_splits=2, test_weeks=2, min_train_weeks=6)
    assert [(tr.tolist(), te.tolist()) for tr, te in splits] == [
        ([0, 1, 2, 3, 4, 5], [6, 7]),
        ([0, 1, 2, 3, 4, 5, 6, 7], [8, 9]),
    ]


def test_walk_forward_needs_train_plus_all_test_weeks() -> None:
    feats = _panel({"A": [1.0] * 9})
    with pytest.raises(InsufficientWalkForwardDataError):
        generate_walk_forward_splits(feats, n_splits=2, test_weeks=2, min_train_weeks=6)
    assert len(generate_walk_forward_splits(feats, n_splits=2, test_weeks=2, min_train_weeks=5)) == 2


def test_walk_forward_defaults() -> None:
    feats = _panel({"A": [1.0] * 40})
    splits = generate_walk_forward_splits(feats)
    assert len(splits) == 4
    assert [te.tolist() for _, te in splits][0] == [24, 25, 26, 27]
    with pytest.raises(InsufficientWalkForwardDataError):
        generate_walk_forward_splits(_panel({"A": [1.0] * 39}))


def test_single_step_features_with_full_history() -> None:
    history = [float(v) for v in range(1, 11)]
    f = build_single_step_weekly_features(date(2026, 3, 2), history)
    assert f == {
        "week_of_year": 10.0,
        "month": 3.0,
        "lag_1w": 10.0,
        "lag_2w": 9.0,
        "lag_4w": 7.0,
        "lag_8w": 3.0,
        "rolling_mean_4w": 8.5,
        "rolling_std_4w": pytest.approx(np.std([7, 8, 9, 10])),
        "rolling_mean_8w": 6.5,
    }


def test_single_step_features_fall_back_to_the_history_mean() -> None:
    f = build_single_step_weekly_features(date(2026, 1, 5), [2.0, 4.0, 6.0])
    assert f["lag_1w"] == 6.0
    assert f["lag_2w"] == 4.0
    assert f["lag_4w"] == 4.0
    assert f["lag_8w"] == 4.0
    assert f["rolling_mean_4w"] == 4.0
    assert f["rolling_mean_8w"] == 4.0
    exact_four = build_single_step_weekly_features(date(2026, 1, 5), [1.0, 2.0, 3.0, 4.0])
    assert exact_four["lag_4w"] == 1.0


def test_single_step_features_with_no_history_are_zero() -> None:
    f = build_single_step_weekly_features(pd.Timestamp("2026-06-01"), [])
    assert {k: v for k, v in f.items() if k not in ("week_of_year", "month")} == {
        "lag_1w": 0.0,
        "lag_2w": 0.0,
        "lag_4w": 0.0,
        "lag_8w": 0.0,
        "rolling_mean_4w": 0.0,
        "rolling_std_4w": 0.0,
        "rolling_mean_8w": 0.0,
    }
    assert f["month"] == 6.0
