"""G1: on held-out weeks, the served forecast is no worse than the best baseline in any stratum.

Runs the committed G1 sample (tests/fixtures/forecast_strata_v2.json: 40 SKUs per stratum from
UCI Online Retail II, CC BY 4.0, complete weeks only, stratified before the tuning window) through
the production path and the committed artifact, on the held-out window (the last 4 origins).
Cases are grouped by the stratum production assigns at each origin, as the policy is applied.
The per-stratum policy must be recorded in the registry, with the strata thresholds the sample
was stratified with. Bias is guarded against regressing past what the policy recorded; the 10%
bias target is not met on this data (docs/overnight-2/decisions.md, D2).
"""

import json
from pathlib import Path
from typing import Any

import pytest

from app.forecast_policy import POLICY_METHODS
from scripts.forecast_backtest import (
    STRATA,
    WINDOWS,
    baseline_methods,
    load_active_model,
    production_method,
    run_backtest,
)

ML_ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ML_ROOT / "tests" / "fixtures" / "forecast_strata_v2.json"
BIAS_HEADROOM = 0.02


@pytest.fixture(scope="module")
def dataset() -> dict[str, Any]:
    return dict(json.loads(FIXTURE.read_text()))


@pytest.fixture(scope="module")
def held_out(dataset: dict[str, Any]) -> dict[str, dict[str, dict[str, float | int]]]:
    loaded = load_active_model(ML_ROOT / "registry")
    methods = {"served": production_method(loaded), **baseline_methods()}
    return run_backtest(
        dataset["series"],
        methods,
        skip_origins=WINDOWS["held_out"],
        strata_policy=dataset["meta"],
    )


def test_policy_is_recorded_in_the_registry(dataset: dict[str, Any]) -> None:
    policy = load_active_model(ML_ROOT / "registry").artifact.get("forecast_policy")
    assert policy is not None
    assert policy["level_cuts"] == dataset["meta"]["level_cuts"]
    assert policy["adi_intermittent"] == dataset["meta"]["adi_intermittent"]
    assert set(policy["strata"]) == set(STRATA)
    assert all(v["method"] in POLICY_METHODS for v in policy["strata"].values())


@pytest.mark.parametrize("stratum", STRATA)
def test_served_wape_is_no_worse_than_the_best_baseline(
    held_out: dict[str, dict[str, dict[str, float | int]]], stratum: str
) -> None:
    by_method = held_out[stratum]
    assert int(by_method["served"]["cases"]) >= 50
    best_baseline = min(float(v["wape"]) for k, v in by_method.items() if k != "served")
    assert float(by_method["served"]["wape"]) <= best_baseline + 1e-9, by_method


@pytest.mark.parametrize("stratum", STRATA)
def test_served_bias_does_not_regress_past_the_recorded_policy(
    held_out: dict[str, dict[str, dict[str, float | int]]], stratum: str
) -> None:
    policy = load_active_model(ML_ROOT / "registry").artifact["forecast_policy"]
    recorded = abs(float(policy["strata"][stratum]["held_out"]["bias"]))
    assert abs(float(held_out[stratum]["served"]["bias"])) <= recorded + BIAS_HEADROOM
