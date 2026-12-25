"""J6 / audit-2 G4: the forecast is made in whole weeks, but `totalPredictedQty` is the demand over
exactly `horizonDays`: the full weeks plus the matching share of the last one. A 10-day forecast
of 5 a week totals 5 + 5 * 3/7, not 10."""

from datetime import date, timedelta

from app.demand_forecast import run_demand_forecast
from app.schemas import ForecastRequest, HistoryPoint
from tests.test_forecast_policy import POLICY, _with_policy

WEEKLY = [4.0, 6.0, 5.0, 5.0, 4.0, 6.0, 5.0, 5.0, 5.0, 5.0]


def _request(horizon_days: int) -> ForecastRequest:
    start = date(2026, 1, 5)
    points = [
        HistoryPoint(date=start + timedelta(weeks=i), quantity=round(q))
        for i, q in enumerate(WEEKLY)
    ]
    return ForecastRequest(sku="SKU-H", horizon_days=horizon_days, history=points)


def test_the_total_covers_exactly_the_horizon() -> None:
    resp = run_demand_forecast(_with_policy(POLICY), _request(10))
    assert [p.predicted_qty for p in resp.forecast] == [5.0, 5.0]
    assert resp.total_predicted_qty == round(5.0 + 5.0 * 3 / 7, 2)


def test_whole_weeks_and_short_horizons() -> None:
    assert run_demand_forecast(_with_policy(POLICY), _request(14)).total_predicted_qty == 10.0
    assert run_demand_forecast(_with_policy(POLICY), _request(7)).total_predicted_qty == 5.0
    assert run_demand_forecast(_with_policy(POLICY), _request(3)).total_predicted_qty == round(
        5.0 * 3 / 7, 2
    )


def test_no_forecast_totals_zero_for_any_horizon() -> None:
    one_week = ForecastRequest(
        sku="SKU-H",
        horizon_days=3,
        history=[HistoryPoint(date=date(2026, 1, 5), quantity=2)],
    )
    resp = run_demand_forecast(_with_policy(POLICY), one_week)
    assert (resp.status, resp.forecast, resp.total_predicted_qty) == ("insufficient_history", [], 0)
