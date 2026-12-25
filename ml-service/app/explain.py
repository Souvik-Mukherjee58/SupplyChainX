"""Pure prediction helpers and feature contribution attribution utilities."""

from collections import defaultdict
from datetime import date, timedelta
from typing import Any

import numpy as np
import numpy.typing as npt

from app.exceptions import EmptyForecastHistoryError
from app.schemas import FeatureContribution, HistoryPoint


def predict_single(
    estimator: Any,
    feature_row: npt.NDArray[np.float64],
    use_log_target: bool,
) -> float:
    """Run single-row regression inference and invert log1p transform if enabled."""
    raw = float(estimator.predict(feature_row)[0])
    val = float(np.expm1(raw)) if use_log_target else raw
    return max(0.0, val)


def compute_feature_contributions(
    estimator: Any,
    feature_row: npt.NDArray[np.float64],
    feature_columns: list[str],
    feature_means: dict[str, float],
    base_prediction: float,
    use_log_target: bool,
) -> list[FeatureContribution]:
    """Compute ablation-based feature contributions in a single batched estimator pass."""
    if not feature_columns:
        return []

    batch = np.repeat(feature_row, len(feature_columns), axis=0)
    for idx, col in enumerate(feature_columns):
        batch[idx, idx] = feature_means.get(col, float(feature_row[0, idx]))

    raw_preds = np.asarray(estimator.predict(batch), dtype=np.float64)
    baseline_preds = np.expm1(raw_preds) if use_log_target else raw_preds
    baseline_preds = np.maximum(0.0, baseline_preds)

    contributions: list[FeatureContribution] = []
    for idx, col in enumerate(feature_columns):
        contrib = float(base_prediction - float(baseline_preds[idx]))
        contributions.append(
            FeatureContribution(
                feature=col,
                value=round(float(feature_row[0, idx]), 3),
                contribution=round(contrib, 3),
            )
        )
    contributions.sort(key=lambda item: abs(item.contribution), reverse=True)
    return contributions


def observed_weekly_series(
    history: list[HistoryPoint], as_of: date | None = None
) -> tuple[date, list[float]]:
    """Dense W-MON weekly totals from the first observed week.

    Without ``as_of`` the series ends at the last observed week. With it (review R6), the series
    ends at the last complete week before ``as_of``: weeks with no demand since the last sale
    count as zeros, and the incomplete current week is left out, as in the backtests.
    """
    if not history:
        raise EmptyForecastHistoryError()
    current_week = as_of - timedelta(days=as_of.weekday()) if as_of else None
    weekly_totals: dict[date, float] = defaultdict(float)
    for item in history:
        week_start = item.date - timedelta(days=item.date.weekday())
        if current_week is None or week_start < current_week:
            weekly_totals[week_start] += float(item.quantity)
    if not weekly_totals:
        return (current_week or date.min) - timedelta(weeks=1), []
    min_week = min(weekly_totals)
    max_week = current_week - timedelta(weeks=1) if current_week else max(weekly_totals)
    span_weeks = ((max_week - min_week).days // 7) + 1
    series = [
        float(weekly_totals.get(min_week + timedelta(weeks=offset), 0.0))
        for offset in range(span_weeks)
    ]
    return max_week, series


def aggregate_daily_history_to_weekly(
    history: list[HistoryPoint], as_of: date | None = None
) -> tuple[date, list[float]]:
    """Weekly demand series padded to the 8 weeks the features need, using this SKU's own mean."""
    max_week, series = observed_weekly_series(history, as_of)
    if len(series) < 8:
        pad_val = float(np.mean(series))
        series = [pad_val] * (8 - len(series)) + series
    return max_week, series
