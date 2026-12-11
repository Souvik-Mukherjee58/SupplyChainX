from datetime import date, timedelta
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from sklearn.ensemble import RandomForestRegressor
import numpy as np

from app.config import Settings
from app.main import create_app
from app.registry import ModelRegistry, RegistryIntegrityError
from app.features import FEATURE_COLUMNS


def _seed_test_registry(registry_dir: Path) -> None:
    registry = ModelRegistry(registry_dir)
    rng = np.random.default_rng(42)
    X = rng.normal(10, 3, size=(60, len(FEATURE_COLUMNS)))
    y = np.maximum(1.0, 0.5 * X[:, 0] + 0.3 * X[:, 1] + rng.normal(0, 1, size=60))
    model = RandomForestRegressor(n_estimators=10, random_state=42).fit(X, y)

    artifact = {
        "estimator": model,
        "feature_columns": FEATURE_COLUMNS,
        "feature_means": {col: float(X[:, idx].mean()) for idx, col in enumerate(FEATURE_COLUMNS)},
        "residual_std": 2.5,
        "residual_q10": -2.0,
        "residual_q90": 2.5,
        "default_sku_mean": 12.0,
    }

    registry.save_version(
        model_name="demand_forecast",
        version="v-test-1",
        artifact=artifact,
        metadata={
            "algorithm": "random_forest",
            "metrics": {
                "random_forest": {"mae": 1.8, "rmse": 2.3, "smape": 14.2},
                "seasonal_naive": {"mae": 3.1, "rmse": 4.0, "smape": 25.0},
            },
            "selected_metrics": {"mae": 1.8, "rmse": 2.3, "smape": 14.2},
        },
    )
    registry.promote_cas("demand_forecast", "v-test-1", expected_cas_seq=0)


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
        assert health.json()["active_models"]["demand_forecast"] == "v-test-1"

        # Unauthorized without internal token
        unauth = client.post(
            "/forecast",
            json={"sku": "SKU-1", "horizonDays": 7, "history": []},
        )
        assert unauth.status_code == 401

        start = date(2026, 11, 1)
        history = [
            {"date": (start + timedelta(days=i)).isoformat(), "quantity": 10 + (i % 5)}
            for i in range(30)
        ]

        res = client.post(
            "/forecast",
            headers={"X-Internal-Token": "secret-token"},
            json={"sku": "SKU-1", "horizonDays": 7, "history": history},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["sku"] == "SKU-1"
        assert body["horizonDays"] == 7
        assert body["modelName"] == "demand_forecast"
        assert body["modelVersion"] == "v-test-1"
        assert body["algorithm"] == "random_forest"
        assert len(body["forecast"]) == 7
        for point in body["forecast"]:
            assert 0 <= point["lowerBound"] <= point["predictedQty"] <= point["upperBound"]
        assert "rmse" in body["metrics"]
        assert len(body["featureContributions"]) > 0

