"""The demand total a forecast reports for its horizon (audit-2 G4)."""

from app.schemas import ForecastPoint


def horizon_total(points: list[ForecastPoint], horizon_days: int) -> float:
    """Demand over exactly ``horizon_days`` (G4): the full weeks, plus the share of the last week
    that falls inside the horizon. The points stay weekly."""
    full_weeks, extra_days = divmod(horizon_days, 7)
    total = sum(point.predicted_qty for point in points[:full_weeks])
    if extra_days and len(points) > full_weeks:
        total += points[full_weeks].predicted_qty * extra_days / 7
    return round(total, 2)
