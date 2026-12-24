"""F9: the demand forecast must hold up across sales volumes, not only for best sellers.

Runs the stratified rolling-origin backtest (scripts/forecast_backtest.py) on a fixed sample of
real weekly series (tests/fixtures/forecast_strata.json: 40 SKUs per stratum from UCI Online
Retail II, CC BY 4.0, stratified on data before the first origin) through the production
forecast path and the committed model artifact. Tolerances come from the backtest recorded in
docs/evidence/sde3/F9-backtest-after.json, with headroom; see the model card.
"""

import json
from pathlib import Path

import pytest

from scripts.forecast_backtest import (
    STRATA,
    default_methods,
    load_active_model,
    run_backtest,
)

ML_ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ML_ROOT / "tests" / "fixtures" / "forecast_strata.json"

# Upper bounds on pooled WAPE per stratum, and on the size of the pooled bias.
MAX_WAPE = {"slow": 0.85, "medium": 0.85, "fast": 0.6, "intermittent": 0.95}
MAX_ABS_BIAS = 0.6


@pytest.fixture(scope="module")
def backtest() -> dict[str, dict[str, dict[str, float | int]]]:
    series = json.loads(FIXTURE.read_text())
    return run_backtest(series, default_methods(load_active_model(ML_ROOT / "registry")))


@pytest.mark.parametrize("stratum", STRATA)
def test_wape_within_tolerance(
    backtest: dict[str, dict[str, dict[str, float | int]]], stratum: str
) -> None:
    model = backtest[stratum]["model"]
    assert model["cases"] >= 100
    assert model["wape"] <= MAX_WAPE[stratum], model


@pytest.mark.parametrize("stratum", STRATA)
def test_no_gross_bias(
    backtest: dict[str, dict[str, dict[str, float | int]]], stratum: str
) -> None:
    assert abs(float(backtest[stratum]["model"]["bias"])) <= MAX_ABS_BIAS, backtest[stratum]


@pytest.mark.parametrize("stratum", STRATA)
def test_beats_or_matches_simple_baselines(
    backtest: dict[str, dict[str, dict[str, float | int]]], stratum: str
) -> None:
    by_method = backtest[stratum]
    model_wape = float(by_method["model"]["wape"])
    assert model_wape <= float(by_method["moving_average_8w"]["wape"]) + 0.02, by_method
    assert model_wape <= float(by_method["seasonal_naive"]["wape"]) + 0.02, by_method
