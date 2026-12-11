import json
from pathlib import Path
import sys
import numpy as np
import pandas as pd

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.registry import ModelRegistry  # noqa: E402


def calculate_psi(expected_probs: list[float], edges: list[float], actual_values: np.ndarray) -> float:
    counts, _ = np.histogram(actual_values, bins=np.array(edges, dtype=float))
    actual_probs = counts / max(1, len(actual_values))

    eps = 1e-6
    psi = 0.0
    for e_p, a_p in zip(expected_probs, actual_probs):
        e = max(float(e_p), eps)
        a = max(float(a_p), eps)
        psi += (a - e) * np.log(a / e)
    return float(psi)


def check_feature_drift(
    baseline_psi: dict[str, dict[str, list[float]]],
    new_features_df: pd.DataFrame,
    threshold: float = 0.25,
) -> dict:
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
    print(json.dumps({"model": "demand_forecast", "version": meta["version"], "features_monitored": list(baseline.keys())}, indent=2))

