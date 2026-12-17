"""Pin the Python side of the Node/Python feature parity fixture and the rounding rule."""

import math
from pathlib import Path

import numpy as np

from hypothesis import given
from hypothesis import strategies as st

from app.feature_math import (
    anomaly_features,
    round4,
    round_half_up_array,
    supplier_on_time_rate,
)
from scripts.export_feature_parity_fixture import build_fixture, fixture_path, render


def test_committed_fixture_equals_a_fresh_export() -> None:
    assert fixture_path().read_text(encoding="utf-8") == render(build_fixture())


def test_fixture_has_at_least_200_cases_per_family_and_exact_ties() -> None:
    fixture = build_fixture()
    assert len(fixture["anomaly"]) >= 200
    assert len(fixture["delay"]) >= 200
    ratios = {case["expected"]["unitCostRatio"] for case in fixture["anomaly"]}
    assert 0.0313 in ratios  # 1/32 = 0.03125 rounds half up, not half-even to 0.0312


def test_round4_rounds_exact_ties_up_not_to_even() -> None:
    assert round4(1 / 32) == 0.0313
    assert round4(3 / 32) == 0.0938
    assert round4(5 / 64) == 0.0781  # 0.078125 -> 0.0781 (below the tie after scaling)
    assert round4(-1 / 32) == -0.0312  # half toward +inf


@given(st.floats(min_value=-1e6, max_value=1e6, allow_nan=False))
def test_round4_is_within_half_a_unit_and_idempotent(x: float) -> None:
    r = round4(x)
    assert abs(r - x) <= 0.00005 + 1e-9
    assert round4(r) == r or math.isclose(round4(r), r, abs_tol=1e-12)


def test_default_history_uses_reorder_point_prior() -> None:
    f = anomaly_features(
        movement_type="adjustment",
        quantity_delta=-30,
        unit_cost_paise=None,
        created_at_ms=0,
        product_unit_cost_paise=200,
        reorder_point=None,
        prior_quantity_deltas=[5, 6],
    )
    assert f == {
        "absQty": 30.0,
        "qtyToAvgRatio": 1.5,
        "qtyZVsProduct": 2.0,
        "isNegativeAdjustment": 1,
        "hourOfDay": 0,
        "unitCostRatio": 1.0,
    }


def test_history_of_three_switches_to_population_statistics() -> None:
    f = anomaly_features(
        movement_type="issue",
        quantity_delta=-12,
        unit_cost_paise=300,
        created_at_ms=13 * 3_600_000,
        product_unit_cost_paise=200,
        reorder_point=50,
        prior_quantity_deltas=[-4, 8, -12],
    )
    assert f["qtyToAvgRatio"] == 1.5
    assert f["qtyZVsProduct"] == round4((12 - 8) / math.sqrt(32 / 3))
    assert f["isNegativeAdjustment"] == 0
    assert f["hourOfDay"] == 13
    assert f["unitCostRatio"] == 1.5


def test_zero_product_cost_gives_neutral_ratio() -> None:
    f = anomaly_features(
        movement_type="receipt",
        quantity_delta=1,
        unit_cost_paise=999,
        created_at_ms=0,
        product_unit_cost_paise=0,
        reorder_point=0,
        prior_quantity_deltas=[],
    )
    assert f["unitCostRatio"] == 1.0
    assert f["qtyToAvgRatio"] == 0.05  # reorder point 0 falls back to 10, prior mean 20


def test_supplier_rate_prior_and_ratio() -> None:
    assert supplier_on_time_rate(None, None) == 0.85
    assert supplier_on_time_rate(3, 0) == 0.85
    assert supplier_on_time_rate(None, 4) == 0.0
    assert supplier_on_time_rate(1, 32) == 0.0313


@given(st.lists(st.floats(min_value=-1e6, max_value=1e6, allow_nan=False), min_size=1, max_size=50))
def test_array_rounding_equals_scalar_round4(values: list[float]) -> None:
    rounded = round_half_up_array(np.array(values), 4)
    assert [float(v) for v in rounded] == [round4(v) for v in values]


def test_training_generator_rounds_like_serving_not_half_even() -> None:
    ties = np.array([1 / 32, -1 / 32, 3 / 32])
    assert list(round_half_up_array(ties, 4)) == [0.0313, -0.0312, 0.0938]
    assert list(np.round(ties, 4)) != [0.0313, -0.0312, 0.0938]  # half-even disagrees
    source = (Path(__file__).resolve().parents[1] / "scripts" / "generate_synthetic_datasets.py").read_text(
        encoding="utf-8"
    )
    assert "np.round(" not in source


def test_fixture_contains_negative_z_score_ties() -> None:
    z_scores = {case["expected"]["qtyZVsProduct"] for case in build_fixture()["anomaly"]}
    assert {-0.0312, -0.0937} <= z_scores
