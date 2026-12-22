"""Cold-start and low-history SKUs.

No borrowed global mean, an explicit status, and intervals in the SKU's own units.
"""

import math
from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.test_api import seed_all_three_models

TOKEN = "secret-token"
# The seeded test model (tests/test_api.py::seed_all_three_models).
Q10, Q90, REFERENCE_LEVEL = -5.0, 6.0, 20.0
MONDAY = date(2026, 10, 5)


@pytest.fixture
def client(tmp_path: Path):
    seed_all_three_models(tmp_path)
    settings = Settings(ML_REGISTRY_DIR=str(tmp_path), ML_INTERNAL_TOKEN=TOKEN)
    with TestClient(create_app(settings)) as c:
        yield c


def _daily(days: int, qty: int) -> list[dict]:
    return [
        {"date": (MONDAY + timedelta(days=i)).isoformat(), "quantity": qty} for i in range(days)
    ]


def _forecast(client: TestClient, history: list[dict], horizon_days: int = 14) -> dict:
    res = client.post(
        "/forecast",
        headers={"X-Internal-Token": TOKEN},
        json={"sku": "SKU-COLD", "horizonDays": horizon_days, "history": history},
    )
    assert res.status_code == 200
    return res.json()


def test_an_unseen_sku_gets_an_explicit_insufficient_history_result(client: TestClient) -> None:
    body = _forecast(client, [])
    assert body["status"] == "insufficient_history"
    assert body["historyWeeks"] == 0
    assert body["forecast"] == []
    assert body["totalPredictedQty"] == 0
    assert body["featureContributions"] == []


def test_a_single_week_of_history_is_still_insufficient(client: TestClient) -> None:
    body = _forecast(client, _daily(5, 3))
    assert body["status"] == "insufficient_history"
    assert body["historyWeeks"] == 1
    assert body["forecast"] == []


def test_a_low_history_sku_is_forecast_from_its_own_level_and_flagged(client: TestClient) -> None:
    body = _forecast(client, _daily(21, 4))  # 3 weeks at 28 a week
    assert body["status"] == "low_history"
    assert body["historyWeeks"] == 3
    assert len(body["forecast"]) == 2
    # Nothing in the inputs comes from the training set's average SKU (20 a week).
    contributions = {c["feature"]: c["value"] for c in body["featureContributions"]}
    assert contributions["lag_1w"] == 28.0
    assert contributions["rolling_mean_8w"] == 28.0


def test_a_sku_with_enough_history_is_ok(client: TestClient) -> None:
    body = _forecast(client, _daily(60, 2))
    assert body["status"] == "ok"
    assert body["historyWeeks"] == 9


@pytest.mark.parametrize("daily_qty", [1, 100])
def test_interval_width_scales_with_the_skus_own_level(client: TestClient, daily_qty: int) -> None:
    body = _forecast(client, _daily(60, daily_qty), horizon_days=21)
    level = (60 * daily_qty) / 9  # observed weekly mean: 60 days span 9 Monday-weeks
    scale = level / REFERENCE_LEVEL
    for step, point in enumerate(body["forecast"], start=1):
        pred = point["predictedQty"]
        widen = math.sqrt(step)
        # Prediction and bounds are each rounded to 0.01, hence the tolerance.
        expected_upper = max(pred, pred + Q90 * scale * widen)
        expected_lower = max(0.0, pred + Q10 * scale * widen)
        assert point["upperBound"] == pytest.approx(expected_upper, abs=0.011)
        assert point["lowerBound"] == pytest.approx(expected_lower, abs=0.011)


def test_a_small_sku_no_longer_gets_the_panel_wide_band(client: TestClient) -> None:
    small = _forecast(client, _daily(60, 1), horizon_days=7)["forecast"][0]
    large = _forecast(client, _daily(60, 100), horizon_days=7)["forecast"][0]
    small_upper = small["upperBound"] - small["predictedQty"]
    large_upper = large["upperBound"] - large["predictedQty"]
    assert large_upper == pytest.approx(small_upper * 100, abs=0.02 * 100)
