"""H1: on held-out SKUs and weeks, reorders at the lead-time quantile reach the target service.

Simulates a weekly-review, order-up-to policy on tests/fixtures/reorder_eval_skus.json: SKUs of
UCI Online Retail II (CC BY 4.0) that neither the G1 point-forecast policy nor the H1 quantile
policy was fitted on, over weeks after the calibration data ends, with lead times of 1, 2 and 4
weeks. Per stratum, the quantile policy registered in the active artifact must reach a cycle
service level (share of weeks without a stockout) within 3 points of the 95% target and serve
better than the point-forecast policy it replaces.

Stock is compared with the simple safety-stock rule (mean + z * sd) with z tuned on these same
weeks to reach the same service. The H1 target, no more stock than that rule, is met for medium
SKUs only: slow SKUs hold 3.0% more, fast 0.5% and intermittent 3.5% (docs/overnight-3/report.md).
The test guards against the gap growing past STOCK_HEADROOM; it does not claim the target.
"""

import json
from pathlib import Path
from typing import Any

import pytest

from app.forecast_policy import STRATA
from app.lead_time_quantile import QUANTILE_METHODS
from scripts.forecast_backtest import load_active_model
from scripts.reorder_evaluation import EVAL_FIXTURE, evaluate

ML_ROOT = Path(__file__).resolve().parent.parent
TARGET = 0.95
TOLERANCE = 0.03
STOCK_HEADROOM = 0.04


@pytest.fixture(scope="module")
def result() -> dict[str, Any]:
    loaded = load_active_model(ML_ROOT / "registry")
    return evaluate(json.loads(EVAL_FIXTURE.read_text()), loaded)


def test_quantile_policy_is_recorded_in_the_registry() -> None:
    policy = load_active_model(ML_ROOT / "registry").artifact.get("lead_time_quantile")
    assert policy is not None
    assert set(policy["strata"]) == set(STRATA)
    assert all(v["method"] in QUANTILE_METHODS for v in policy["strata"].values())
    assert policy["strata"]["intermittent"]["method"] == "markov_bootstrap"
    assert set(policy["table"]["errors"]) <= set(STRATA)


def test_evaluation_skus_were_not_used_to_fit() -> None:
    fit = json.loads((ML_ROOT / "tests" / "fixtures" / "forecast_strata_v2.json").read_text())
    held_out = json.loads(EVAL_FIXTURE.read_text())
    assert not set(fit["series"]) & set(held_out["series"])


@pytest.mark.parametrize("stratum", STRATA)
def test_service_level_is_within_three_points_of_the_target(
    result: dict[str, Any], stratum: str
) -> None:
    achieved = float(result["results"]["quantile"][stratum]["cycle_service"])
    assert abs(achieved - TARGET) <= TOLERANCE


@pytest.mark.parametrize("stratum", STRATA)
def test_stock_stays_within_the_recorded_gap_to_the_simple_rule_at_the_same_service(
    result: dict[str, Any], stratum: str
) -> None:
    ours = result["results"]["quantile"][stratum]
    simple = result["results"]["normal_matched"][stratum]
    assert float(simple["cycle_service"]) >= float(ours["cycle_service"])
    assert float(ours["avg_stock"]) <= float(simple["avg_stock"]) * (1 + STOCK_HEADROOM)


@pytest.mark.parametrize("stratum", STRATA)
def test_quantile_policy_serves_better_than_the_point_forecast_policy(
    result: dict[str, Any], stratum: str
) -> None:
    ours = result["results"]["quantile"][stratum]
    old = result["results"]["old_point"][stratum]
    assert float(ours["cycle_service"]) > float(old["cycle_service"])
    assert float(ours["fill_rate"]) > float(old["fill_rate"])
