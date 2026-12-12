"""Forecast evaluation metrics, prediction bounds, PSI bins, and promotion rules."""

from typing import Any

import numpy as np
import numpy.typing as npt

MIN_WAPE_IMPROVEMENT = 0.05
MIN_FOLDS_WON = 3


def compute_wape(y_true: npt.NDArray[np.float64], y_pred: npt.NDArray[np.float64]) -> float:
    """Compute Weighted Absolute Percentage Error (WAPE)."""
    denom = float(np.sum(np.abs(y_true)))
    if denom <= 1e-8:
        return 0.0
    return float(np.sum(np.abs(y_true - y_pred)) / denom)


def compute_smape(y_true: npt.NDArray[np.float64], y_pred: npt.NDArray[np.float64]) -> float:
    """Compute symmetric Mean Absolute Percentage Error (sMAPE %)."""
    denom = np.abs(y_true) + np.abs(y_pred) + 1e-8
    return float(100.0 * np.mean(2.0 * np.abs(y_true - y_pred) / denom))


def compute_prediction_bounds(
    y_pred: npt.NDArray[np.float64],
    q10: float,
    q90: float,
) -> tuple[npt.NDArray[np.float64], npt.NDArray[np.float64]]:
    """Compute prediction intervals with lower bounds strictly clipped at 0."""
    lower = np.maximum(0.0, y_pred + q10)
    upper = np.maximum(y_pred, y_pred + q90)
    return np.asarray(lower, dtype=np.float64), np.asarray(upper, dtype=np.float64)


def evaluate_out_of_sample_coverage(
    y_test: npt.NDArray[np.float64],
    y_pred: npt.NDArray[np.float64],
    prior_residuals: npt.NDArray[np.float64],
) -> dict[str, float] | None:
    """Compute q10/q90 strictly from prior_residuals (folds < k) and evaluate coverage."""
    if len(prior_residuals) == 0:
        return None
    q10 = float(np.quantile(prior_residuals, 0.10))
    q90 = float(np.quantile(prior_residuals, 0.90))
    lower, upper = compute_prediction_bounds(y_pred, q10, q90)
    coverage = float(np.mean((y_test >= lower) & (y_test <= upper)))
    return {
        "q10": round(q10, 4),
        "q90": round(q90, 4),
        "coverage_80": round(coverage, 4),
    }


def compute_psi_bins(series: npt.NDArray[np.float64], n_bins: int = 10) -> dict[str, list[float]]:
    """Compute quantile bin edges and reference proportions for Population Stability Index."""
    quantiles = np.linspace(0, 1, n_bins + 1)
    edges = np.quantile(series, quantiles)
    edges[0] = -np.inf
    edges[-1] = np.inf
    edges = np.unique(edges)
    counts, _ = np.histogram(series, bins=edges)
    probs = (counts / max(1, len(series))).tolist()
    return {"edges": [float(e) for e in edges], "probs": [float(p) for p in probs]}


def evaluate_promotion_decision(
    fold_metrics: list[dict[str, dict[str, Any]]],
    mean_metrics: dict[str, dict[str, float]],
    baseline_key: str = "seasonal_naive",
    min_wape_improvement: float = MIN_WAPE_IMPROVEMENT,
    min_folds_won: int = MIN_FOLDS_WON,
) -> dict[str, Any]:
    """Promote ML only when beating seasonal_naive by >= 5% mean WAPE and >= 3/4 folds."""
    baseline_wape = float(mean_metrics[baseline_key]["wape"])
    eligible: list[dict[str, Any]] = []

    for model_name, metrics in mean_metrics.items():
        if model_name == baseline_key:
            continue
        cand_wape = float(metrics["wape"])
        rel_improvement = (
            (baseline_wape - cand_wape) / baseline_wape if baseline_wape > 1e-8 else 0.0
        )
        folds_won = sum(
            1 for fold in fold_metrics if fold[model_name]["wape"] < fold[baseline_key]["wape"]
        )
        if rel_improvement >= min_wape_improvement and folds_won >= min_folds_won:
            eligible.append(
                {
                    "algorithm": model_name,
                    "wape": cand_wape,
                    "rel_improvement": round(rel_improvement, 4),
                    "folds_won": folds_won,
                }
            )

    if eligible:
        winner = min(eligible, key=lambda c: float(c["wape"]))
        return {
            "selected_algorithm": winner["algorithm"],
            "is_baseline": False,
            "reason": (
                f"{winner['algorithm']} beat {baseline_key} by "
                f"{winner['rel_improvement'] * 100:.2f}% WAPE "
                f"and won {winner['folds_won']}/{len(fold_metrics)} folds"
            ),
            "folds_won": winner["folds_won"],
            "relative_wape_improvement": winner["rel_improvement"],
        }

    return {
        "selected_algorithm": baseline_key,
        "is_baseline": True,
        "reason": (
            f"No candidate achieved >= {min_wape_improvement * 100:.0f}% WAPE improvement "
            f"and >= {min_folds_won}/{len(fold_metrics)} folds won; serving {baseline_key} baseline"
        ),
        "folds_won": 0,
        "relative_wape_improvement": 0.0,
    }
