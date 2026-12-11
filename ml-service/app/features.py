import numpy as np
import pandas as pd

MIN_ACTIVE_WEEKS = 26
MIN_SPAN_WEEKS = 52
MIN_MEAN_WEEKLY_QTY = 5.0

FEATURE_COLUMNS = [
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


def build_weekly_panel(
    cleaned_df: pd.DataFrame,
    top_n_skus: int = 50,
    min_active_weeks: int = MIN_ACTIVE_WEEKS,
    min_span_weeks: int = MIN_SPAN_WEEKS,
    min_mean_weekly_qty: float = MIN_MEAN_WEEKLY_QTY,
) -> tuple[pd.DataFrame, dict[str, int]]:
    """Aggregate transactions to weekly SKU demand, zero-fill missing weeks, and filter sparse SKUs."""
    df = cleaned_df.copy()
    # Normalize each timestamp to Monday start of its ISO week
    dt = pd.to_datetime(df["InvoiceDate"]).dt.normalize()
    df["week_start"] = dt - pd.to_timedelta(dt.dt.day_of_week, unit="D")

    weekly_raw = df.groupby(["StockCode", "week_start"], as_index=False)["Quantity"].sum()
    global_min = weekly_raw["week_start"].min()
    global_max = weekly_raw["week_start"].max()
    all_weeks = pd.date_range(global_min, global_max, freq="W-MON")

    sku_stats = weekly_raw.groupby("StockCode").agg(
        active_weeks=("Quantity", lambda s: int((s > 0).sum())),
        total_qty=("Quantity", "sum"),
        first_week=("week_start", "min"),
        last_week=("week_start", "max"),
    )
    sku_stats["span_weeks"] = ((sku_stats["last_week"] - sku_stats["first_week"]).dt.days // 7) + 1
    sku_stats["mean_weekly_qty"] = sku_stats["total_qty"] / len(all_weeks)

    eligible = sku_stats[
        (sku_stats["active_weeks"] >= min_active_weeks)
        & (sku_stats["span_weeks"] >= min_span_weeks)
        & (sku_stats["mean_weekly_qty"] >= min_mean_weekly_qty)
    ]
    selected_skus = (
        eligible.sort_values("total_qty", ascending=False).head(top_n_skus).index.tolist()
    )

    if not selected_skus:
        raise ValueError("No SKUs meet the minimum weekly history requirements")

    filtered = weekly_raw[weekly_raw["StockCode"].isin(selected_skus)]
    panels = []
    for sku, grp in filtered.groupby("StockCode"):
        indexed = grp.set_index("week_start")["Quantity"].reindex(all_weeks, fill_value=0)
        panels.append(
            pd.DataFrame(
                {
                    "StockCode": sku,
                    "week_start": all_weeks,
                    "Quantity": indexed.values.astype(float),
                }
            )
        )

    panel = pd.concat(panels, ignore_index=True)
    panel = panel.sort_values(["StockCode", "week_start"]).reset_index(drop=True)
    filter_report = {
        "candidate_skus": int(len(sku_stats)),
        "eligible_skus": int(len(eligible)),
        "selected_skus": int(len(selected_skus)),
        "total_weeks": int(len(all_weeks)),
    }
    return panel, filter_report


def build_forecast_features(panel_df: pd.DataFrame) -> pd.DataFrame:
    """Build strictly causal weekly lag and rolling features via shift(1)."""
    df = panel_df.sort_values(["StockCode", "week_start"]).copy()
    grouped = df.groupby("StockCode")["Quantity"]

    df["week_of_year"] = df["week_start"].dt.isocalendar().week.astype(float)
    df["month"] = df["week_start"].dt.month.astype(float)

    # Strictly causal lags via shift(1..8) weeks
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

    return df.dropna(subset=FEATURE_COLUMNS).reset_index(drop=True)


def generate_walk_forward_splits(
    feat_df: pd.DataFrame,
    n_splits: int = 4,
    test_weeks: int = 4,
    min_train_weeks: int = 24,
) -> list[tuple[np.ndarray, np.ndarray]]:
    """Generate expanding-window chronological walk-forward folds over unique weekly timestamps."""
    unique_weeks = np.sort(feat_df["week_start"].unique())
    total_weeks = len(unique_weeks)
    required_weeks = min_train_weeks + n_splits * test_weeks
    if total_weeks < required_weeks:
        raise ValueError(
            f"Not enough unique weeks ({total_weeks}) for {n_splits} walk-forward folds of {test_weeks}w"
        )

    splits: list[tuple[np.ndarray, np.ndarray]] = []
    first_test_start = total_weeks - n_splits * test_weeks

    for fold in range(n_splits):
        test_start_idx = first_test_start + fold * test_weeks
        test_end_idx = test_start_idx + test_weeks
        train_weeks = set(unique_weeks[:test_start_idx])
        test_weeks_set = set(unique_weeks[test_start_idx:test_end_idx])

        train_idx = feat_df.index[feat_df["week_start"].isin(train_weeks)].to_numpy()
        test_idx = feat_df.index[feat_df["week_start"].isin(test_weeks_set)].to_numpy()
        splits.append((train_idx, test_idx))

    return splits


def build_single_step_weekly_features(
    target_week_start: pd.Timestamp,
    weekly_history: list[float],
) -> dict[str, float]:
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
