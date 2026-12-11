from datetime import date, timedelta
from pathlib import Path
import numpy as np
import pytest
from fastapi.testclient import TestClient
from sklearn.ensemble import RandomForestRegressor

from app.config import Settings
from app.features import FEATURE_COLUMNS
from app.main import create_app
from app.registry import ModelRegistry, RegistryIntegrityError


def _seed_test_registry(registry_dir: Path) -> None:
    registry = ModelRegistry(registry_dir)
    rng = np.random.default_rng(42)
    X = rng.normal(20, 5, size=(60, len(FEATURE_COLUMNS)))
    y = np.maximum(1.0, 0.5 * X[:, 2] + 0.3 * X[:, 4] + rng.normal(0, 2, size=60))
    model = RandomForestRegressor(n_estimators=10, random_state=42).fit(X, np.log1p(y))

    artifact = {
        "estimator": model,
        "feature_columns": FEATURE_COLUMNS,
        "feature_means": {col: float(X[:, idx].mean()) for idx, col in enumerate(FEATURE_COLUMNS)},
        "use_log_target": True,
        "residual_q10": -5.0,
        "residual_q90": 6.0,
        "empirical_coverage_80": 0.80,
        "default_sku_mean": 20.0,
    }

    registry.save_version(
        model_name="demand_forecast",
        version="v-test-weekly-1",
        artifact=artifact,
        metadata={
            "algorithm": "random_forest",
            "is_baseline": False,
            "granularity": "weekly",
            "metrics": {
                "random_forest": {"wape": 0.22, "mase": 0.81, "mae": 4.2, "rmse": 5.8, "smape": 19.0, "empirical_coverage_80": 0.80},
                "seasonal_naive": {"wape": 0.31, "mase": 1.0, "mae": 5.2, "rmse": 7.0, "smape": 25.0, "empirical_coverage_80": 0.80},
            },
            "selected_metrics": {
                "wape": 0.22,
                "mase": 0.81,
                "mae": 4.2,
                "rmse": 5.8,
                "smape": 19.0,
                "empirical_coverage_80": 0.80,
            },
        },
    )
    registry.promote_cas("demand_forecast", "v-test-weekly-1", expected_cas_seq=0)


def test_app_refuses_startup_when_registry_missing_or_tampered(tmp_path: Path):
    settings = Settings(ML_REGISTRY_DIR=str(tmp_path), ML_INTERNAL_TOKEN="secret-token")
    app = create_app(settings)
    with pytest.raises(RegistryIntegrityError):
        with TestClient(app):
            pass


def test_forecast_endpoint_contract_and_auth(tmp_path: Path):
    _seed_test_registry(tmp_path)
    settings = Settings(ML_REGISTRY_DIR=str(tmp_path), ML_INTERNAL_TOKEN="secret-token")
    app = create_app(settings)

    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["active_models"]["demand_forecast"] == "v-test-weekly-1"

        unauth = client.post(
            "/forecast",
            json={"sku": "SKU-1", "horizonDays": 14, "history": []},
        )
        assert unauth.status_code == 401

        start = date(2026, 10, 5)
        history = [
            {"date": (start + timedelta(days=i)).isoformat(), "quantity": 5 + (i % 7)}
            for i in range(60)
        ]

        res = client.post(
            "/forecast",
            headers={"X-Internal-Token": "secret-token"},
            json={"sku": "SKU-1", "horizonDays": 14, "history": history},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["sku"] == "SKU-1"
        assert body["horizonDays"] == 14
        assert body["granularity"] == "weekly"
        assert body["isBaseline"] is False
        assert body["modelVersion"] == "v-test-weekly-1"
        assert body["algorithm"] == "random_forest"
        assert len(body["forecast"]) == 2
        for point in body["forecast"]:
            assert 0 <= point["lowerBound"] <= point["predictedQty"] <= point["upperBound"]
        assert "wape" in body["metrics"]
        assert "mase" in body["metrics"]
        assert len(body["featureContributions"]) > 0
