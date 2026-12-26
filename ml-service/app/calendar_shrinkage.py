"""Calendar-effect shrinkage for low-history series (overnight-7 E3, ADR-053).

The demand model learned its calendar (``week_of_year``, ``month``) from one retailer's data
(UCI Online Retail II). A tenant with less than a year of its own history cannot have shown that
pattern, so the calendar's effect on its forecast is shrunk toward zero: the prediction is blended
between the model's own prediction and the calendar-neutral one (the same row averaged over every
calendar week of the year), by how much of the first 26 weeks the tenant's own history covers.
"""

from collections.abc import Mapping
from datetime import date
from typing import Any

import numpy as np
import numpy.typing as npt

CALENDAR_FEATURES: tuple[str, ...] = ("week_of_year", "month")
# Below `start_weeks` the calendar has no effect; it reaches full effect at `full_weeks`. The
# ramp (0 to 26 weeks) was chosen on the tuning window only (ADR-053).
DEFAULT_POLICY: Mapping[str, float] = {"start_weeks": 0.0, "full_weeks": 26.0}


def calendar_weight(history_weeks: int, policy: Mapping[str, Any] | None = None) -> float:
    """How much of the learned calendar effect a series with this much history keeps (0 to 1)."""
    p = {**DEFAULT_POLICY, **(policy or {})}
    start, full = float(p["start_weeks"]), float(p["full_weeks"])
    if history_weeks >= full:
        return 1.0
    if history_weeks <= start:
        return 0.0
    return (history_weeks - start) / (full - start)


def calendar_neutral_rows(
    feature_row: npt.NDArray[np.float64], feature_columns: list[str], year: int
) -> npt.NDArray[np.float64]:
    """The row once per ISO week of ``year`` (weeks 1-52), each with that week's month."""
    rows = np.repeat(feature_row, 52, axis=0)
    week_idx = feature_columns.index("week_of_year")
    month_idx = feature_columns.index("month") if "month" in feature_columns else None
    for i in range(52):
        rows[i, week_idx] = float(i + 1)
        if month_idx is not None:
            rows[i, month_idx] = float(date.fromisocalendar(year, i + 1, 1).month)
    return rows


def _to_qty(raw: npt.NDArray[Any], use_log_target: bool) -> npt.NDArray[np.float64]:
    vals = np.asarray(raw, dtype=np.float64)
    return np.asarray(np.maximum(0.0, np.expm1(vals) if use_log_target else vals), dtype=np.float64)


def shrunk_prediction(
    estimator: Any,
    feature_row: npt.NDArray[np.float64],
    feature_columns: list[str],
    use_log_target: bool,
    weight: float,
    target_week: date,
) -> tuple[float, float]:
    """The prediction with the calendar's effect scaled by ``weight``, and the model's own one."""
    full = float(_to_qty(np.asarray(estimator.predict(feature_row)), use_log_target)[0])
    if weight >= 1.0 or "week_of_year" not in feature_columns:
        return full, full
    rows = calendar_neutral_rows(feature_row, feature_columns, target_week.isocalendar().year)
    neutral = float(np.mean(_to_qty(np.asarray(estimator.predict(rows)), use_log_target)))
    return max(0.0, neutral + weight * (full - neutral)), full
