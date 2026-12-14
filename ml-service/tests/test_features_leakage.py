from datetime import datetime, timedelta
import numpy as np
import pandas as pd
import pytest

from app.features import (
    FEATURE_COLUMNS,
    build_forecast_features,
    build_weekly_panel,
    generate_walk_forward_splits,
    select_eligible_skus,
)


def _sample_cleaned_df(weeks: int = 60, include_sparse_sku: bool = True) -> pd.DataFrame:
    rng = np.random.default_rng(42)
    start = datetime(2010, 1, 4)  # Monday
    rows = []
    for w in range(weeks):
        dt = start + timedelta(weeks=w)
        for sku in ["SKU_A", "SKU_B"]:
            rows.append(
                {
                    "Invoice": f"INV_{w}_{sku}",
                    "StockCode": sku,
                    "Description": sku,
                    "Quantity": int(40 + 10 * np.sin(2 * np.pi * w / 4) + rng.integers(0, 8)),
                    "InvoiceDate": dt,
                    "Price": 5.0,
                }
            )
    if include_sparse_sku:
        for w in range(5):
            rows.append(
                {
                    "Invoice": f"INV_S_{w}",
                    "StockCode": "SPARSE_SKU",
                    "Description": "SPARSE",
                    "Quantity": 2,
                    "InvoiceDate": start + timedelta(weeks=w),
                    "Price": 5.0,
                }
            )
    return pd.DataFrame(rows)


def test_weekly_panel_filters_sparse_skus_by_history_rule():
    df = _sample_cleaned_df(weeks=72, include_sparse_sku=True)
    panel, report = build_weekly_panel(df, top_n_skus=10)
    assert set(panel["StockCode"].unique()) == {"SKU_A", "SKU_B"}
    assert report["candidate_skus"] == 3
    assert report["eligible_skus"] == 2

    with pytest.raises(ValueError, match="No SKUs meet"):
        build_weekly_panel(_sample_cleaned_df(weeks=10, include_sparse_sku=False))


def test_sku_selection_ignores_data_after_cutoff():
    df = _sample_cleaned_df(weeks=72, include_sparse_sku=False)
    cutoff = pd.Timestamp(datetime(2010, 1, 4) + timedelta(weeks=56))

    selected_orig, _ = select_eligible_skus(df, selection_cutoff_week=cutoff, top_n_skus=2)

    # Inject a brand-new mega-volume SKU_FUTURE strictly after the cutoff and inflate SKU_B after cutoff
    future_rows = [
        {
            "Invoice": f"INV_FUT_{i}",
            "StockCode": "SKU_FUTURE",
            "Description": "Future Spike",
            "Quantity": 100000,
            "InvoiceDate": cutoff.to_pydatetime() + timedelta(weeks=i),
            "Price": 5.0,
        }
        for i in range(12)
    ]
    df_mutated = pd.concat([df, pd.DataFrame(future_rows)], ignore_index=True)
    df_mutated.loc[
        (df_mutated["InvoiceDate"] >= cutoff.to_pydatetime()) & (df_mutated["StockCode"] == "SKU_B"),
        "Quantity",
    ] = 999999

    selected_mutated, _ = select_eligible_skus(
        df_mutated, selection_cutoff_week=cutoff, top_n_skus=2
    )
    assert selected_orig == selected_mutated
    assert "SKU_FUTURE" not in selected_mutated


def test_features_have_no_future_leakage():
    df = _sample_cleaned_df(weeks=72, include_sparse_sku=False)
    panel, _ = build_weekly_panel(df, top_n_skus=2)
    feat_df = build_forecast_features(panel)

    df_perturbed = df.copy()
    cutoff = datetime(2010, 1, 4) + timedelta(weeks=62)
    mask = (df_perturbed["InvoiceDate"] >= cutoff) & (df_perturbed["StockCode"] == "SKU_A")
    df_perturbed.loc[mask, "Quantity"] = 99999

    panel_p, _ = build_weekly_panel(df_perturbed, top_n_skus=2)
    feat_p = build_forecast_features(panel_p)

    before_orig = feat_df[feat_df["week_start"] < pd.Timestamp(cutoff)].sort_values(
        ["StockCode", "week_start"]
    )
    before_pert = feat_p[feat_p["week_start"] < pd.Timestamp(cutoff)].sort_values(
        ["StockCode", "week_start"]
    )

    pd.testing.assert_frame_equal(
        before_orig[FEATURE_COLUMNS].reset_index(drop=True),
        before_pert[FEATURE_COLUMNS].reset_index(drop=True),
    )


def test_walk_forward_splits_are_strictly_chronological():
    df = _sample_cleaned_df(weeks=72, include_sparse_sku=False)
    panel, _ = build_weekly_panel(df, top_n_skus=2)
    feat_df = build_forecast_features(panel)
    splits = generate_walk_forward_splits(feat_df, n_splits=4, test_weeks=4, min_train_weeks=24)

    assert len(splits) == 4
    for train_idx, test_idx in splits:
        max_train_date = feat_df.loc[train_idx, "week_start"].max()
        min_test_date = feat_df.loc[test_idx, "week_start"].min()
        assert max_train_date < min_test_date


def test_midweek_alignment_exact_lag_values_and_boundary_errors():
    # Two transactions in the same ISO week (Wed + Sun) must merge onto Monday 2025-01-06;
    # Monday 2025-01-13 belongs to the next week.
    midweek_df = pd.DataFrame(
        [
            {"Invoice": "1", "StockCode": "A", "Quantity": 12, "InvoiceDate": "2025-01-08"},
            {"Invoice": "2", "StockCode": "A", "Quantity": 8, "InvoiceDate": "2025-01-12"},
            {"Invoice": "3", "StockCode": "A", "Quantity": 30, "InvoiceDate": "2025-01-13"},
            {"Invoice": "4", "StockCode": "B", "Quantity": 100, "InvoiceDate": "2025-01-08"},
        ]
    )
    with pytest.raises(ValueError, match="No SKU history available"):
        select_eligible_skus(midweek_df, selection_cutoff_week=pd.Timestamp("2025-01-06"))

    selected, sel_rep = select_eligible_skus(
        midweek_df,
        top_n_skus=1,
        min_active_weeks=1,
        min_span_weeks=1,
        min_mean_weekly_qty=5.0,
    )
    assert selected == ["B"]
    assert sel_rep == {
        "candidate_skus": 2,
        "eligible_skus": 2,
        "selected_skus": 1,
        "selection_window_weeks": 2,
    }

    panel, panel_rep = build_weekly_panel(
        midweek_df,
        holdout_weeks=1,
        top_n_skus=2,
        min_active_weeks=1,
        min_span_weeks=1,
        min_mean_weekly_qty=5.0,
    )
    assert panel_rep["total_weeks"] == 2
    assert panel_rep["selection_cutoff_week"] == "2025-01-13"
    # Pre-selected SKU with short weeks preserves selection_cutoff_week=None when weeks <= holdout
    panel2, panel2_rep = build_weekly_panel(midweek_df, holdout_weeks=10, selected_skus=["A"])
    assert panel2_rep["selection_cutoff_week"] is None
    assert panel2["Quantity"].tolist() == [20.0, 30.0]

    # Exact lag / rolling feature verification on deterministic 9-week series
    weeks = pd.date_range("2025-01-06", periods=9, freq="W-MON")
    qty_panel = pd.DataFrame(
        {"StockCode": ["SKU1"] * 9, "week_start": weeks, "Quantity": [10, 20, 30, 40, 50, 60, 70, 80, 90]}
    )
    feats = build_forecast_features(qty_panel)
    assert len(feats) == 1
    row = feats.iloc[0]
    assert row["lag_1w"] == 80.0
    assert row["lag_2w"] == 70.0
    assert row["lag_4w"] == 50.0
    assert row["lag_8w"] == 10.0
    assert row["rolling_mean_4w"] == pytest.approx(65.0)
    assert row["rolling_std_4w"] == pytest.approx(float(np.std([50, 60, 70, 80], ddof=0)))
    assert row["rolling_mean_8w"] == pytest.approx(45.0)

    # Walk-forward insufficient weeks vs exact minimum boundary
    small_feats = pd.DataFrame({"week_start": pd.date_range("2025-01-06", periods=11, freq="W-MON")})
    with pytest.raises(ValueError, match="Not enough unique weeks"):
        generate_walk_forward_splits(small_feats, n_splits=2, test_weeks=2, min_train_weeks=8)

    exact_feats = pd.DataFrame({"week_start": pd.date_range("2025-01-06", periods=12, freq="W-MON")})
    exact_splits = generate_walk_forward_splits(exact_feats, n_splits=2, test_weeks=2, min_train_weeks=8)
    assert len(exact_splits) == 2
    assert len(exact_splits[0][0]) == 8 and len(exact_splits[0][1]) == 2
    assert len(exact_splits[1][0]) == 10 and len(exact_splits[1][1]) == 2

    from app.features import build_single_step_weekly_features

    empty_step = build_single_step_weekly_features(pd.Timestamp("2025-03-03"), [])
    assert empty_step["lag_1w"] == 0.0
    assert empty_step["rolling_mean_8w"] == 0.0
    step = build_single_step_weekly_features(pd.Timestamp("2025-03-10"), [10, 20, 30, 40, 50, 60, 70, 80])
    assert step["week_of_year"] == 11.0
    assert step["month"] == 3.0
    assert step["lag_1w"] == 80.0
    assert step["lag_2w"] == 70.0
    assert step["lag_4w"] == 50.0
    assert step["lag_8w"] == 10.0
    assert step["rolling_mean_4w"] == pytest.approx(65.0)
    assert step["rolling_std_4w"] == pytest.approx(float(np.std([50, 60, 70, 80], ddof=0)))
    assert step["rolling_mean_8w"] == pytest.approx(45.0)

