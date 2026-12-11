from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.dummy import DummyRegressor

from app.registry import ModelRegistry
from scripts.check_drift import check_feature_drift
from scripts.retrain_and_compare import retrain_and_compare
from scripts.train_forecast import compute_psi_bins


def test_psi_drift_detection_flags_shifted_distribution():
    rng = np.random.default_rng(42)
    baseline_vals = rng.normal(50, 5, size=500)
    shifted_vals = rng.normal(85, 5, size=500)

    baseline_psi = {"lag_1w": compute_psi_bins(baseline_vals)}

    no_drift = check_feature_drift(baseline_psi, pd.DataFrame({"lag_1w": baseline_vals}), threshold=0.25)
    assert no_drift["drift_detected"] is False

    drifted = check_feature_drift(baseline_psi, pd.DataFrame({"lag_1w": shifted_vals}), threshold=0.25)
    assert drifted["drift_detected"] is True
    assert "lag_1w" in drifted["drifted_features"]


def test_retrain_and_compare_never_promotes_worse_model(tmp_path: Path, monkeypatch):
    registry = ModelRegistry(tmp_path)
    registry.save_version(
        model_name="demand_forecast",
        version="v-good",
        artifact=DummyRegressor(strategy="mean").fit([[1]], [10]),
        metadata={
            "algorithm": "xgboost",
            "selected_metrics": {"wape": 0.25, "mase": 0.85, "mae": 2.0, "rmse": 3.0, "smape": 12.0},
            "validation_report": {"cleaned_rows": 1000},
            "filter_report": {"selected_skus": 50},
        },
    )
    registry.promote_cas("demand_forecast", "v-good", expected_cas_seq=0)

    def fake_train_worse(_xlsx, reg_dir, _card, promote=False):
        ModelRegistry(reg_dir).save_version(
            model_name="demand_forecast",
            version="v-worse",
            artifact=DummyRegressor(strategy="mean").fit([[1]], [10]),
            metadata={
                "algorithm": "random_forest",
                "selected_metrics": {"wape": 0.45, "mase": 1.15, "mae": 4.0, "rmse": 5.5, "smape": 20.0},
            },
        )
        return {
            "version": "v-worse",
            "algorithm": "random_forest",
            "decision": {"selected_algorithm": "random_forest", "is_baseline": False},
            "mean_metrics": {"random_forest": {"wape": 0.45, "mase": 1.15, "mae": 4.0, "rmse": 5.5, "smape": 20.0}},
        }

    monkeypatch.setattr("scripts.retrain_and_compare.train_and_register", fake_train_worse)
    res = retrain_and_compare(tmp_path / "dummy.xlsx", tmp_path, tmp_path / "card.md")
    assert res["promoted"] is False
    assert res["active_version"] == "v-good"
    assert registry.get_pointer("demand_forecast")["active_version"] == "v-good"
