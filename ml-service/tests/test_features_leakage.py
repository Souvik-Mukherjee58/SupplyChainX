from datetime import datetime, timedelta
import numpy as np
import pandas as pd

from app.features import FEATURE_COLUMNS, build_daily_panel, build_forecast_features, generate_walk_forward_splits


def _sample_cleaned_df(days: int = 90) -> pd.DataFrame:
    rng = np.random.default_rng(42)
    start = datetime(2010, 1, 1)
    rows = []
    for d in range(days):
        dt = start + timedelta(days=d)
        for sku in ["SKU_A", "SKU_B"]:
            rows.append(
                {
                    "Invoice": f"INV_{d}_{sku}",
                    "StockCode": sku,
                    "Description": sku,
                    "Quantity": int(20 + 5 * np.sin(2 * np.pi * d / 7) + rng.integers(0, 4)),
                    "InvoiceDate": dt,
                    "Price": 5.0,
                    "Country": "United Kingdom",
                }
            )
    return pd.DataFrame(rows)


def test_features_have_no_future_leakage():
    df = _sample_cleaned_df(90)
    panel = build_daily_panel(df, top_n_skus=2)
    feat_df = build_forecast_features(panel)

    # Perturb the final 10 days for SKU_A massively and verify features BEFORE the perturbation cutoff are identical
    df_perturbed = df.copy()
    cutoff = datetime(2010, 1, 1) + timedelta(days=75)
    mask = (df_perturbed["InvoiceDate"] >= cutoff) & (df_perturbed["StockCode"] == "SKU_A")
    df_perturbed.loc[mask, "Quantity"] = 99999

    panel_p = build_daily_panel(df_perturbed, top_n_skus=2)
    feat_p = build_forecast_features(panel_p)

    before_orig = feat_df[feat_df["date"] < pd.Timestamp(cutoff)].sort_values(["StockCode", "date"])
    before_pert = feat_p[feat_p["date"] < pd.Timestamp(cutoff)].sort_values(["StockCode", "date"])

    pd.testing.assert_frame_equal(
        before_orig[FEATURE_COLUMNS].reset_index(drop=True),
        before_pert[FEATURE_COLUMNS].reset_index(drop=True),
    )


def test_walk_forward_splits_are_strictly_chronological():
    df = _sample_cleaned_df(120)
    panel = build_daily_panel(df, top_n_skus=2)
    feat_df = build_forecast_features(panel)
    splits = generate_walk_forward_splits(feat_df, n_splits=3, test_days=14, min_train_days=45)

    assert len(splits) == 3
    for train_idx, test_idx in splits:
        max_train_date = feat_df.loc[train_idx, "date"].max()
        min_test_date = feat_df.loc[test_idx, "date"].min()
        assert max_train_date < min_test_date

