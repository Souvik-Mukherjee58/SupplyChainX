"""Exact-value tests for scripts/forecast_metrics.py: error metrics, intervals, PSI bins and promotion."""

import numpy as np
import pytest

from scripts.forecast_metrics import (
    compute_prediction_bounds,
    compute_psi_bins,
    compute_smape,
    compute_wape,
    evaluate_out_of_sample_coverage,
    evaluate_promotion_decision,
)


def test_wape_guards_only_a_zero_denominator() -> None:
    assert compute_wape(np.array([0.0, 0.0]), np.array([1.0, 1.0])) == 0.0
    assert compute_wape(np.array([0.5]), np.array([1.0])) == 1.0  # denominator 0.5 is real
    assert compute_wape(np.array([4.0, 6.0]), np.array([5.0, 3.0])) == pytest.approx(0.4)


def test_smape_epsilon_is_added_not_subtracted() -> None:
    # both zero: 2 * 0 / (0 + 0 + 1e-8) = 0; with the epsilon subtracted it would be 0 / -1e-8 = -0.0
    assert compute_smape(np.array([0.0]), np.array([0.0])) == 0.0
    assert compute_smape(np.array([2.0]), np.array([2.0])) == 0.0
    assert compute_smape(np.array([1.0]), np.array([3.0])) == pytest.approx(100.0, rel=1e-6)
    assert compute_smape(np.array([1e-9]), np.array([0.0])) == pytest.approx(
        100 * 2 * 1e-9 / (1e-9 + 1e-8)
    )


def test_bounds_are_float64_and_clip_lower_at_zero() -> None:
    lower, upper = compute_prediction_bounds(np.array([1, 5]), -3.0, 2.0)
    assert lower.dtype == np.float64 and upper.dtype == np.float64
    assert lower.tolist() == [0.0, 2.0]
    assert upper.tolist() == [3.0, 7.0]


def test_coverage_counts_points_on_both_bounds_and_rounds_to_four() -> None:
    prior = np.array([-1.0] * 5 + [1.0] * 5)  # q10 = -1, q90 = 1
    y_pred = np.array([10.0, 10.0, 10.0])
    y_test = np.array([9.0, 11.0, 12.0])  # on the lower bound, on the upper bound, outside
    res = evaluate_out_of_sample_coverage(y_test, y_pred, prior)
    assert res == {"q10": -1.0, "q90": 1.0, "coverage_80": 0.6667}
    odd = evaluate_out_of_sample_coverage(
        np.array([0.0]), np.array([0.0]), np.array([0.123456, 0.234567])
    )
    assert odd is not None
    assert odd["q10"] == round(float(np.quantile([0.123456, 0.234567], 0.1)), 4)
    assert odd["q90"] == round(float(np.quantile([0.123456, 0.234567], 0.9)), 4)
    assert evaluate_out_of_sample_coverage(np.array([1.0]), np.array([1.0]), np.array([])) is None


def test_psi_bins_have_open_outer_edges_and_sum_to_one() -> None:
    series = np.arange(1.0, 11.0)
    bins = compute_psi_bins(series, n_bins=5)
    assert len(bins["edges"]) == 6
    assert bins["edges"][0] == -np.inf
    assert bins["edges"][-1] == np.inf
    assert bins["edges"][1:-1] == pytest.approx([2.8, 4.6, 6.4, 8.2])
    assert bins["probs"] == pytest.approx([0.2, 0.2, 0.2, 0.2, 0.2])
    default = compute_psi_bins(np.arange(100.0))
    assert len(default["probs"]) == 10
    single = compute_psi_bins(np.array([3.0]), n_bins=2)
    assert sum(single["probs"]) == pytest.approx(1.0)


def _folds(cand: list[float], base: list[float]) -> list[dict[str, dict[str, float]]]:
    return [{"xgb": {"wape": c}, "seasonal_naive": {"wape": b}} for c, b in zip(cand, base)]


def test_promotion_requires_strictly_better_folds_and_at_least_the_minimum_gain() -> None:
    mean = {"seasonal_naive": {"wape": 0.40}, "xgb": {"wape": 0.38}}  # exactly 5% better
    won = evaluate_promotion_decision(_folds([0.3, 0.3, 0.3, 0.5], [0.4] * 4), mean)
    assert won["selected_algorithm"] == "xgb"
    assert won["is_baseline"] is False
    assert won["relative_wape_improvement"] == 0.05
    assert won["reason"] == "xgb beat seasonal_naive by 5.00% WAPE and won 3/4 folds"
    assert won["folds_won"] == 3

    tied = evaluate_promotion_decision(_folds([0.4, 0.4, 0.3, 0.3], [0.4] * 4), mean)
    assert tied["selected_algorithm"] == "seasonal_naive"  # ties do not count as wins
    assert tied == {
        "selected_algorithm": "seasonal_naive",
        "is_baseline": True,
        "reason": (
            "No candidate achieved >= 5% WAPE improvement and >= 3/4 folds won; "
            "serving seasonal_naive baseline"
        ),
        "folds_won": 0,
        "relative_wape_improvement": 0.0,
    }


def test_promotion_rounds_improvement_to_four_places_and_handles_a_zero_baseline() -> None:
    mean = {"seasonal_naive": {"wape": 0.3}, "xgb": {"wape": 0.2}}
    res = evaluate_promotion_decision(_folds([0.1] * 4, [0.3] * 4), mean)
    assert res["relative_wape_improvement"] == 0.3333
    zero = evaluate_promotion_decision(
        _folds([0.0] * 4, [0.1] * 4), {"seasonal_naive": {"wape": 0.0}, "xgb": {"wape": 0.0}}
    )
    assert zero["is_baseline"] is True


def test_an_improvement_of_exactly_the_minimum_is_enough() -> None:
    # (20 - 19) / 20 is exactly the double 0.05, so this pins `>=` rather than `>`.
    assert (20.0 - 19.0) / 20.0 == 0.05
    mean = {"seasonal_naive": {"wape": 20.0}, "xgb": {"wape": 19.0}}
    res = evaluate_promotion_decision(_folds([1.0] * 4, [2.0] * 4), mean)
    assert res["selected_algorithm"] == "xgb"
