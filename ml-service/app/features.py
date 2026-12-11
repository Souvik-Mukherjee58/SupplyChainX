import numpy as np
import pandas as pd

FEATURE_COLUMNS = [
    "day_of_week",
    "month",
    "is_weekend",
    "lag_1",
    "lag_7",
    "lag_14",
    "lag_28",
    "rolling_mean_7",
    "rolling_std_7",
    "rolling_mean_28",
]


def build_daily_panel(cleaned_df: pd.DataFrame, top_n_skus: int = 50) -> pd.DataFrame:
    df = cleaned_df.copy()
    df["date"] = pd.to_datetime(df["InvoiceDate"]).dt.normalize()

    top_skus = (
        df.groupby("StockCode")["Quantity"]
        .sum()
        .sort_values(ascending=False)
        .head(top_n_skus)
        .index.tolist()
    )
    df = df[df["StockCode"].isin(top_skus)]

    daily = df.groupby(["StockCode", "date"], as_index=False)["Quantity"].sum()
    global_min = daily["date"].min()
    global_max = daily["date"].max()
    all_dates = pd.date_range(global_min, global_max, freq="D")

    panels = []
    for sku, grp in daily.groupby("StockCode"):
        indexed = grp.set_index("date")["Quantity"].reindex(all_dates, fill_value=0)
        panels.append(
            pd.DataFrame(
                {
                    "StockCode": sku,
                    "date": all_dates,
                    "Quantity": indexed.values.astype(float),
                }
            )
        )

    panel = pd.concat(panels, ignore_index=True)
    return panel.sort_values(["StockCode", "date"]).reset_index(drop=True)


def build_forecast_features(panel_df: pd.DataFrame) -> pd.DataFrame:
    df = panel_df.sort_values(["StockCode", "date"]).copy()
    grouped = df.groupby("StockCode")["Quantity"]

    df["day_of_week"] = df["date"].dt.day_of_week.astype(float)
    df["month"] = df["date"].dt.month.astype(float)
    df["is_weekend"] = (df["day_of_week"] >= 5).astype(float)

    # Strictly causal lags & rolling stats via shift(1) so target at t is never leaked into t features
    df["lag_1"] = grouped.shift(1)
    df["lag_7"] = grouped.shift(7)
    df["lag_14"] = grouped.shift(14)
    df["lag_28"] = grouped.shift(28)

    shifted = grouped.shift(1)
    df["rolling_mean_7"] = shifted.groupby(df["StockCode"]).transform(
        lambda s: s.rolling(7, min_periods=7).mean()
    )
    df["rolling_std_7"] = shifted.groupby(df["StockCode"]).transform(
        lambda s: s.rolling(7, min_periods=7).std(ddof=0)
    )
    df["rolling_mean_28"] = shifted.groupby(df["StockCode"]).transform(
        lambda s: s.rolling(28, min_periods=28).mean()
    )

    df = df.dropna(subset=FEATURE_COLUMNS).reset_index(drop=True)
    return df


def generate_walk_forward_splits(
    feat_df: pd.DataFrame,
    n_splits: int = 4,
    test_days: int = 14,
    min_train_days: int = 60,
) -> list[tuple[np.ndarray, np.ndarray]]:
    unique_dates = np.sort(feat_df["date"].unique())
    total_days = len(unique_dates)
    required_days = min_train_days + n_splits * test_days
    if total_days < required_days:
        raise ValueError(
            f"Not enough unique days ({total_days}) for {n_splits} walk-forward folds of {test_days}d"
        )

    splits: list[tuple[np.ndarray, np.ndarray]] = []
    first_test_start = total_days - n_splits * test_days

    for fold in range(n_splits):
        test_start_idx = first_test_start + fold * test_days
        test_end_idx = test_start_idx + test_days
        train_dates = set(unique_dates[:test_start_idx])
        test_dates = set(unique_dates[test_start_idx:test_end_idx])

        train_idx = feat_df.index[feat_df["date"].isin(train_dates)].to_numpy()
        test_idx = feat_df.index[feat_df["date"].isin(test_dates)].to_numpy()
        splits.append((train_idx, test_idx))

    return splits


def build_single_step_features(target_date: pd.Timestamp, history_values: list[float]) -> dict[str, float]:
    n = len(history_values)
    fallback = float(np.mean(history_values)) if n > 0 else 0.0

    def lag(k: int) -> float:
        return float(history_values[-k]) if n >= k else fallback

    tail_7 = history_values[-7:] if n >= 1 else [fallback]
    tail_28 = history_values[-28:] if n >= 1 else [fallback]

    return {
        "day_of_week": float(target_date.day_of_week),
        "month": float(target_date.month),
        "is_weekend": 1.0 if target_date.day_of_week >= 5 else 0.0,
        "lag_1": lag(1),
        "lag_7": lag(7),
        "lag_14": lag(14),
        "lag_28": lag(28),
        "rolling_mean_7": float(np.mean(tail_7)),
        "rolling_std_7": float(np.std(tail_7, ddof=0)),
        "rolling_mean_28": float(np.mean(tail_28)),
    }

