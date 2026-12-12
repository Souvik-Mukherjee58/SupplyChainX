from datetime import date, timedelta
from typing import Any
import numpy as np
import pandas as pd

from app.schemas import FeatureContribution, HistoryPoint


def predict_single(estimator: Any, X_step: np.ndarray, use_log_target: bool) -> float:
    raw = float(estimator.predict(X_step)[0])
    val = float(np.expm1(raw)) if use_log_target else raw
    return max(0.0, val)


def compute_feature_contributions(
    estimator: Any,
    feature_row: np.ndarray,
    feature_columns: list[str],
    feature_means: dict[str, float],
    base_prediction: float,
    use_log_target: bool,
) -> list[FeatureContribution]:
    contributions: list[FeatureContribution] = []
    for idx, col in enumerate(feature_columns):
        perturbed = feature_row.copy()
        perturbed[0, idx] = feature_means.get(col, float(feature_row[0, idx]))
        baseline_pred = predict_single(estimator, perturbed, use_log_target)
        contrib = float(base_prediction - baseline_pred)
        contributions.append(
            FeatureContribution(
                feature=col,
                value=round(float(feature_row[0, idx]), 3),
                contribution=round(contrib, 3),
            )
        )
    contributions.sort(key=lambda c: abs(c.contribution), reverse=True)
    return contributions


def aggregate_daily_history_to_weekly(
    history: list[HistoryPoint],
    default_mean: float,
) -> tuple[date, list[float]]:
    if not history:
        today = date.today()
        monday = today - timedelta(days=today.weekday())
        return monday, [default_mean] * 8

    df = pd.DataFrame([{"date": pd.Timestamp(h.date), "qty": float(h.quantity)} for h in history])
    df["week_start"] = df["date"] - pd.to_timedelta(df["date"].dt.day_of_week, unit="D")
    weekly = df.groupby("week_start", as_index=True)["qty"].sum().sort_index()
    full_weeks = pd.date_range(weekly.index.min(), weekly.index.max(), freq="W-MON")
    series = weekly.reindex(full_weeks, fill_value=0.0).tolist()
    last_week_start = full_weeks[-1].date()

    if len(series) < 8:
        pad_val = float(np.mean(series)) if series else default_mean
        series = [pad_val] * (8 - len(series)) + series

    return last_week_start, series

