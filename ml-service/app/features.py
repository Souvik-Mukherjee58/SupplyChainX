"""Pure causal feature engineering utilities for demand forecasting."""

from datetime import date
from typing import Final

import numpy as np
import numpy.typing as npt
import pandas as pd

from app.exceptions import (
    EmptySkuHistoryError,
    InsufficientSkuHistoryError,
    InsufficientWalkForwardDataError,
)

MIN_ACTIVE_WEEKS = 26
MIN_SPAN_WEEKS = 52
MIN_MEAN_WEEKLY_QTY = 5.0

# pd.Index is immutable yet indexes DataFrames like a column list, which callers rely on.
FEATURE_COLUMNS: Final[pd.Index] = pd.Index(
    [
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
)


def select_eligible_skus(
    cleaned_df: pd.DataFrame,
    selection_cutoff_week: pd.Timestamp | None = None,
    top_n_skus: int = 50,
    min_active_weeks: int = MIN_ACTIVE_WEEKS,
    min_span_weeks: int = MIN_SPAN_WEEKS,
    min_mean_weekly_qty: float = MIN_MEAN_WEEKLY_QTY,
) -> tuple[list[str], dict[str, int]]:
    """Select eligible top SKUs strictly using data with week_start < selection_cutoff_week."""
    df = cleaned_df.copy()
    dt = pd.to_datetime(df["InvoiceDate"]).dt.normalize()
    df["week_start"] = dt - pd.to_timedelta(dt.dt.day_of_week, unit="D")

    if selection_cutoff_week is not None:
        df = df[df["week_start"] < pd.Timestamp(selection_cutoff_week)]

    if df.empty:
        raise EmptySkuHistoryError()

    weekly_raw = df.groupby(["StockCode", "week_start"], as_index=False)["Quantity"].sum()
    span_total_weeks = max(
        1,
        ((weekly_raw["week_start"].max() - weekly_raw["week_start"].min()).days // 7) + 1,
    )

    sku_stats = weekly_raw.groupby("StockCode").agg(
        active_weeks=("Quantity", lambda s: int((s > 0).sum())),
        total_qty=("Quantity", "sum"),
        first_week=("week_start", "min"),
        last_week=("week_start", "max"),
    )
    sku_stats["span_weeks"] = ((sku_stats["last_week"] - sku_stats["first_week"]).dt.days // 7) + 1
    sku_stats["mean_weekly_qty"] = sku_stats["total_qty"] / span_total_weeks

    eligible = sku_stats[
        (sku_stats["active_weeks"] >= min_active_weeks)
        & (sku_stats["span_weeks"] >= min_span_weeks)
        & (sku_stats["mean_weekly_qty"] >= min_mean_weekly_qty)
    ]
    ranked_skus = eligible.sort_values("total_qty", ascending=False).head(top_n_skus).index
    selected_skus: list[str] = [str(sku) for sku in ranked_skus.tolist()]

    if not selected_skus:
        raise InsufficientSkuHistoryError()

    return selected_skus, {
        "candidate_skus": int(len(sku_stats)),
        "eligible_skus": int(len(eligible)),
        "selected_skus": int(len(selected_skus)),
        "selection_window_weeks": int(span_total_weeks),
    }


def build_weekly_panel(
    cleaned_df: pd.DataFrame,
    top_n_skus: int = 50,
    min_active_weeks: int = MIN_ACTIVE_WEEKS,
    min_span_weeks: int = MIN_SPAN_WEEKS,
    min_mean_weekly_qty: float = MIN_MEAN_WEEKLY_QTY,
    selection_cutoff_week: pd.Timestamp | None = None,
    holdout_weeks: int = 16,
    selected_skus: list[str] | None = None,
) -> tuple[pd.DataFrame, dict[str, int | str | None]]:
    """Aggregate transactions to weekly SKU demand using only pre-cutoff SKU selection."""
    df = cleaned_df.copy()
    dt = pd.to_datetime(df["InvoiceDate"]).dt.normalize()
    df["week_start"] = dt - pd.to_timedelta(dt.dt.day_of_week, unit="D")

    global_min = df["week_start"].min()
    global_max = df["week_start"].max()
    all_weeks = pd.date_range(global_min, global_max, freq="W-MON")

    if selected_skus is None:
        if selection_cutoff_week is None and len(all_weeks) > holdout_weeks:
            selection_cutoff_week = pd.Timestamp(all_weeks[-holdout_weeks])
        selected_skus, sel_report = select_eligible_skus(
            df,
            selection_cutoff_week=selection_cutoff_week,
            top_n_skus=top_n_skus,
            min_active_weeks=min_active_weeks,
            min_span_weeks=min_span_weeks,
            min_mean_weekly_qty=min_mean_weekly_qty,
        )
    else:
        sel_report = {
            "candidate_skus": int(df["StockCode"].nunique()),
            "eligible_skus": len(selected_skus),
            "selected_skus": len(selected_skus),
            "selection_window_weeks": len(all_weeks),
        }

    weekly_raw = (
        df[df["StockCode"].isin(selected_skus)]
        .groupby(["StockCode", "week_start"], as_index=False)["Quantity"]
        .sum()
    )

    panels: list[pd.DataFrame] = []
    for sku in selected_skus:
        grp = weekly_raw[weekly_raw["StockCode"] == sku]
        indexed = grp.set_index("week_start")["Quantity"].reindex(all_weeks, fill_value=0)
        panels.append(
            pd.DataFrame(
                {
                    "StockCode": sku,
                    "week_start": all_weeks,
                    "Quantity": indexed.to_numpy(dtype=float),
                }
            )
        )

    panel = pd.concat(panels, ignore_index=True)
    panel = panel.sort_values(["StockCode", "week_start"]).reset_index(drop=True)
    cutoff_iso = (
        pd.Timestamp(selection_cutoff_week).date().isoformat()
        if selection_cutoff_week is not None
        else None
    )
    filter_report: dict[str, int | str | None] = {
        **sel_report,
        "total_weeks": int(len(all_weeks)),
        "selection_cutoff_week": cutoff_iso,
    }
    return panel, filter_report


def build_forecast_features(panel_df: pd.DataFrame) -> pd.DataFrame:
    """Build strictly causal weekly lag and rolling features via shift(1)."""
    df = panel_df.sort_values(["StockCode", "week_start"]).copy()
    grouped = df.groupby("StockCode")["Quantity"]

    df["week_of_year"] = df["week_start"].dt.isocalendar().week.astype(float)
    df["month"] = df["week_start"].dt.month.astype(float)

    df["lag_1w"] = grouped.shift(1)
    df["lag_2w"] = grouped.shift(2)
    df["lag_4w"] = grouped.shift(4)
    df["lag_8w"] = grouped.shift(8)

    shifted = grouped.shift(1)
    df["rolling_mean_4w"] = shifted.groupby(df["StockCode"]).transform(
        lambda s: s.rolling(4, min_periods=4).mean()
    )
    df["rolling_std_4w"] = shifted.groupby(df["StockCode"]).transform(
        lambda s: s.rolling(4, min_periods=4).std(ddof=0)
    )
    df["rolling_mean_8w"] = shifted.groupby(df["StockCode"]).transform(
        lambda s: s.rolling(8, min_periods=8).mean()
    )

    return df.dropna(subset=list(FEATURE_COLUMNS)).reset_index(drop=True)


def generate_walk_forward_splits(
    feat_df: pd.DataFrame,
    n_splits: int = 4,
    test_weeks: int = 4,
    min_train_weeks: int = 24,
) -> list[tuple[npt.NDArray[np.intp], npt.NDArray[np.intp]]]:
    """Generate expanding-window chronological walk-forward folds over unique weekly timestamps."""
    unique_weeks = np.sort(feat_df["week_start"].unique())
    total_weeks = len(unique_weeks)
    required_weeks = min_train_weeks + n_splits * test_weeks
    if total_weeks < required_weeks:
        raise InsufficientWalkForwardDataError.for_weeks(total_weeks, n_splits, test_weeks)

    splits: list[tuple[npt.NDArray[np.intp], npt.NDArray[np.intp]]] = []
    first_test_start = total_weeks - n_splits * test_weeks

    for fold in range(n_splits):
        test_start_idx = first_test_start + fold * test_weeks
        test_end_idx = test_start_idx + test_weeks
        train_weeks = set(unique_weeks[:test_start_idx])
        test_weeks_set = set(unique_weeks[test_start_idx:test_end_idx])

        train_idx = feat_df.index[feat_df["week_start"].isin(train_weeks)].to_numpy(dtype=np.intp)
        test_idx = feat_df.index[feat_df["week_start"].isin(test_weeks_set)].to_numpy(dtype=np.intp)
        splits.append((train_idx, test_idx))

    return splits


def build_single_step_weekly_features(
    target_week_start: date | pd.Timestamp,
    weekly_history: list[float],
) -> dict[str, float]:
    """Build one causal feature row for inference given trailing weekly demand values."""
    n = len(weekly_history)
    fallback = float(np.mean(weekly_history)) if n > 0 else 0.0

    def lag(k: int) -> float:
        return float(weekly_history[-k]) if n >= k else fallback

    tail_4 = weekly_history[-4:] if n >= 1 else [fallback]
    tail_8 = weekly_history[-8:] if n >= 1 else [fallback]

    return {
        "week_of_year": float(target_week_start.isocalendar().week),
        "month": float(target_week_start.month),
        "lag_1w": lag(1),
        "lag_2w": lag(2),
        "lag_4w": lag(4),
        "lag_8w": lag(8),
        "rolling_mean_4w": float(np.mean(tail_4)),
        "rolling_std_4w": float(np.std(tail_4, ddof=0)),
        "rolling_mean_8w": float(np.mean(tail_8)),
    }
