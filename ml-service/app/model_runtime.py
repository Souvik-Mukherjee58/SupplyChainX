"""Loaded-model record and helpers shared by every inference runner (metrics, ablation)."""

from dataclasses import dataclass
from typing import Any

import numpy as np
import numpy.typing as npt

from app.schemas import FeatureContribution


@dataclass(frozen=True)
class LoadedModel:
    """Verified active model artifact and immutable metadata snapshot."""

    artifact: dict[str, Any]
    metadata: dict[str, Any]


def extract_numeric_metrics(metadata: dict[str, Any]) -> dict[str, float]:
    raw_metrics = metadata.get("selected_metrics", {})
    if not isinstance(raw_metrics, dict):
        return {}
    return {
        str(key): round(float(val), 4)
        for key, val in raw_metrics.items()
        if isinstance(val, int | float) and not isinstance(val, bool)
    }


def compute_ablation_contributions(
    scorer: Any,
    features: npt.NDArray[np.float64],
    feature_columns: list[str],
    feature_means: dict[str, float],
    base_score: float,
) -> list[FeatureContribution]:
    contributions: list[FeatureContribution] = []
    for idx, col in enumerate(feature_columns):
        perturbed = features.copy()
        perturbed[0, idx] = feature_means.get(col, float(features[0, idx]))
        baseline_score = float(scorer(perturbed))
        contributions.append(
            FeatureContribution(
                feature=col,
                value=round(float(features[0, idx]), 4),
                contribution=round(base_score - baseline_score, 4),
            )
        )
    contributions.sort(key=lambda item: abs(item.contribution), reverse=True)
    return contributions
