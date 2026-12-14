"""Population Stability Index (PSI) drift check utility."""

import json
import sys
from pathlib import Path
from typing import Any

import numpy as np
import numpy.typing as npt
import pandas as pd

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.registry import ModelRegistry


def calculate_psi(
    expected_probs: list[float],
    edges: list[float],
    actual_values: npt.NDArray[np.float64],
) -> float:
    """Calculate Population Stability Index between expected training bins and new values."""
    counts, _ = np.histogram(actual_values, bins=np.array(edges, dtype=float))
    actual_probs = counts / max(1, len(actual_values))

    eps = 1e-6
    psi = 0.0
    for expected_p, actual_p in zip(expected_probs, actual_probs, strict=False):
        e_val = max(float(expected_p), eps)
        a_val = max(float(actual_p), eps)
        psi += (a_val - e_val) * np.log(a_val / e_val)
    return float(psi)


def check_feature_drift(
    baseline_psi: dict[str, dict[str, list[float]]],
    new_features_df: pd.DataFrame,
    threshold: float = 0.25,
) -> dict[str, Any]:
    """Compute per-feature PSI and flag drifted features exceeding threshold."""
    per_feature: dict[str, float] = {}
    drifted: list[str] = []

    for col, ref in baseline_psi.items():
        if col not in new_features_df.columns:
            continue
        vals = new_features_df[col].dropna().to_numpy(dtype=float)
        if len(vals) == 0:
            continue
        score = round(calculate_psi(ref["probs"], ref["edges"], vals), 6)
        per_feature[col] = score
        if score >= threshold:
            drifted.append(col)

    return {
        "threshold": threshold,
        "drifted_features": drifted,
        "drift_detected": len(drifted) > 0,
        "psi_per_feature": per_feature,
    }


if __name__ == "__main__":
    registry = ModelRegistry(ML_ROOT / "registry")
    _, meta = registry.load_active("demand_forecast")
    baseline = meta.get("baseline_psi", {})
    payload = {
        "model": "demand_forecast",
        "version": meta["version"],
        "features_monitored": list(baseline.keys()),
    }
    print(json.dumps(payload, indent=2))
