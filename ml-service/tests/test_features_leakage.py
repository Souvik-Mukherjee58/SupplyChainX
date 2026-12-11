from datetime import datetime, timedelta
import numpy as np
import pandas as pd
import pytest

from app.features import (
    FEATURE_COLUMNS,
    build_forecast_features,
    build_weekly_panel,
    generate_walk_forward_splits,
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
    df = _sample_cleaned_df(weeks=60, include_sparse_sku=True)
    panel, report = build_weekly_panel(df, top_n_skus=10)
    assert set(panel["StockCode"].unique()) == {"SKU_A", "SKU_B"}
    assert report["candidate_skus"] == 3
    assert report["eligible_skus"] == 2

    with pytest.raises(ValueError, match="No SKUs meet"):
        build_weekly_panel(_sample_cleaned_df(weeks=10, include_sparse_sku=False))


def test_features_have_no_future_leakage():
    df = _sample_cleaned_df(weeks=60, include_sparse_sku=False)
    panel, _ = build_weekly_panel(df, top_n_skus=2)
    feat_df = build_forecast_features(panel)

    # Perturb the final 6 weeks for SKU_A massively and verify features BEFORE cutoff are identical
    df_perturbed = df.copy()
    cutoff = datetime(2010, 1, 4) + timedelta(weeks=50)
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
    df = _sample_cleaned_df(weeks=60, include_sparse_sku=False)
    panel, _ = build_weekly_panel(df, top_n_skus=2)
    feat_df = build_forecast_features(panel)
    splits = generate_walk_forward_splits(feat_df, n_splits=4, test_weeks=4, min_train_weeks=24)

    assert len(splits) == 4
    for train_idx, test_idx in splits:
        max_train_date = feat_df.loc[train_idx, "week_start"].max()
        min_test_date = feat_df.loc[test_idx, "week_start"].min()
        assert max_train_date < min_test_date
