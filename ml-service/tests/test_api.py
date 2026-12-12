from datetime import date, timedelta
from pathlib import Path
import numpy as np
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestRegressor
from app.features import FEATURE_COLUMNS
from app.features_v2 import ANOMALY_FEATURE_COLUMNS, DELAY_FEATURE_COLUMNS
from app.models.robust_zscore import RobustZScoreAnomalyDetector
from app.registry import ModelRegistry, RegistryIntegrityError
from app.config import Settings
from app.main import create_app
from fastapi.testclient import TestClient
import pytest


def seed_all_three_models(registry_dir: Path) -> None:
    registry = ModelRegistry(registry_dir)
    rng = np.random.default_rng(42)

    # 1. demand_forecast
    X_f = rng.normal(20, 5, size=(60, len(FEATURE_COLUMNS)))
    y_f = np.maximum(1.0, 0.5 * X_f[:, 2] + 0.3 * X_f[:, 4] + rng.normal(0, 2, size=60))
    rf = RandomForestRegressor(n_estimators=10, random_state=42).fit(X_f, np.log1p(y_f))
    registry.save_version(
        model_name="demand_forecast",
        version="v-test-weekly-1",
        artifact={
            "estimator": rf,
            "feature_columns": FEATURE_COLUMNS,
            "feature_means": {col: float(X_f[:, idx].mean()) for idx, col in enumerate(FEATURE_COLUMNS)},
            "use_log_target": True,
            "residual_q10": -5.0,
            "residual_q90": 6.0,
            "empirical_coverage_80": 0.80,
            "default_sku_mean": 20.0,
        },
        metadata={
            "algorithm": "random_forest",
            "is_baseline": False,
            "granularity": "weekly",
            "metrics": {"random_forest": {"wape": 0.22, "mase": 0.81}},
            "selected_metrics": {"wape": 0.22, "mase": 0.81, "mae": 4.2, "rmse": 5.8, "smape": 19.0},
        },
    )
    registry.promote_cas("demand_forecast", "v-test-weekly-1", expected_cas_seq=0)

    # 2. delivery_delay
    X_d = rng.normal(0.5, 0.2, size=(60, len(DELAY_FEATURE_COLUMNS)))
    y_d = (X_d[:, 0] > 0.5).astype(int)
    dummy_clf = DummyClassifier(strategy="prior").fit(X_d, y_d)
    registry.save_version(
        model_name="delivery_delay",
        version="v-test-delay-1",
        artifact={
            "estimator": dummy_clf,
            "feature_columns": DELAY_FEATURE_COLUMNS,
            "feature_means": {col: float(X_d[:, idx].mean()) for idx, col in enumerate(DELAY_FEATURE_COLUMNS)},
            "is_synthetic": True,
            "dataset_label": "synthetic",
        },
        metadata={
            "algorithm": "logistic_regression",
            "is_baseline": True,
            "is_synthetic": True,
            "dataset_label": "synthetic",
            "selected_metrics": {"roc_auc": 0.78, "precision": 0.75, "recall": 0.62, "brier_score": 0.19},
        },
    )
    registry.promote_cas("delivery_delay", "v-test-delay-1", expected_cas_seq=0)

    # 3. inventory_anomaly
    X_a = rng.normal(50, 8, size=(60, len(ANOMALY_FEATURE_COLUMNS)))
    z_det = RobustZScoreAnomalyDetector(threshold=3.5).fit(X_a)
    registry.save_version(
        model_name="inventory_anomaly",
        version="v-test-anom-1",
        artifact={
            "estimator": z_det,
            "feature_columns": ANOMALY_FEATURE_COLUMNS,
            "feature_means": {col: float(X_a[:, idx].mean()) for idx, col in enumerate(ANOMALY_FEATURE_COLUMNS)},
            "is_synthetic": True,
            "dataset_label": "synthetic",
        },
        metadata={
            "algorithm": "robust_zscore",
            "is_baseline": True,
            "is_synthetic": True,
            "dataset_label": "synthetic",
            "selected_metrics": {"precision": 0.88, "recall": 0.79, "f1": 0.83, "pr_auc": 0.85},
        },
    )
    registry.promote_cas("inventory_anomaly", "v-test-anom-1", expected_cas_seq=0)


def test_app_refuses_startup_when_any_model_missing_or_tampered(tmp_path: Path):
    settings = Settings(ML_REGISTRY_DIR=str(tmp_path), ML_INTERNAL_TOKEN="secret-token")
    app = create_app(settings)
    with pytest.raises(RegistryIntegrityError):
        with TestClient(app):
            pass


def test_all_ml_endpoints_contract_and_auth(tmp_path: Path):
    seed_all_three_models(tmp_path)
    settings = Settings(ML_REGISTRY_DIR=str(tmp_path), ML_INTERNAL_TOKEN="secret-token")
    app = create_app(settings)

    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        active = health.json()["active_models"]
        assert active["demand_forecast"] == "v-test-weekly-1"
        assert active["delivery_delay"] == "v-test-delay-1"
        assert active["inventory_anomaly"] == "v-test-anom-1"

        # Unauthorized check for all 3 POST endpoints
        assert client.post("/forecast", json={"sku": "SKU-1", "horizonDays": 14, "history": []}).status_code == 401
        assert (
            client.post(
                "/predict/delivery-delay",
                json={
                    "leadTimeDays": 5,
                    "distanceKm": 500,
                    "carrierReliability": 0.9,
                    "supplierOnTimeRate": 0.9,
                    "orderQty": 50,
                    "orderValuePaise": 50000,
                },
            ).status_code
            == 401
        )
        assert (
            client.post(
                "/predict/inventory-anomaly",
                json={"absQty": 200, "qtyToAvgRatio": 4.0, "qtyZVsProduct": 3.5},
            ).status_code
            == 401
        )

        # Forecast
        start = date(2026, 10, 5)
        history = [{"date": (start + timedelta(days=i)).isoformat(), "quantity": 5 + (i % 7)} for i in range(60)]
        f_res = client.post(
            "/forecast",
            headers={"X-Internal-Token": "secret-token"},
            json={"sku": "SKU-1", "horizonDays": 14, "history": history},
        )
        assert f_res.status_code == 200
        assert f_res.json()["modelName"] == "demand_forecast"
        assert len(f_res.json()["forecast"]) == 2

        # Delivery Delay
        d_res = client.post(
            "/predict/delivery-delay",
            headers={"X-Internal-Token": "secret-token"},
            json={
                "leadTimeDays": 4,
                "distanceKm": 1200,
                "carrierReliability": 0.72,
                "supplierOnTimeRate": 0.68,
                "orderQty": 300,
                "orderValuePaise": 450000,
                "isPeakSeason": 1,
                "weatherRiskScore": 0.7,
            },
        )
        assert d_res.status_code == 200
        d_body = d_res.json()
        assert d_body["modelName"] == "delivery_delay"
        assert d_body["isSyntheticData"] is True
        assert d_body["datasetLabel"] == "synthetic"
        assert 0.0 <= d_body["delayedProbability"] <= 1.0
        assert len(d_body["featureContributions"]) == len(DELAY_FEATURE_COLUMNS)

        # Inventory Anomaly (extreme injected spike)
        a_res = client.post(
            "/predict/inventory-anomaly",
            headers={"X-Internal-Token": "secret-token"},
            json={
                "absQty": 900,
                "qtyToAvgRatio": 18.0,
                "qtyZVsProduct": 22.0,
                "isNegativeAdjustment": 1,
                "hourOfDay": 2,
                "unitCostRatio": 4.5,
            },
        )
        assert a_res.status_code == 200
        a_body = a_res.json()
        assert a_body["modelName"] == "inventory_anomaly"
        assert a_body["isSyntheticData"] is True
        assert a_body["datasetLabel"] == "synthetic"
        assert a_body["isAnomaly"] is True
        assert a_body["severity"] in ("warning", "critical")
        assert len(a_body["featureContributions"]) == len(ANOMALY_FEATURE_COLUMNS)

        # Request ID propagation & /metrics internal guard (B1)
        traced = client.get("/health", headers={"X-Request-Id": "trace-ml-001"})
        assert traced.status_code == 200
        assert traced.headers.get("X-Request-Id") == "trace-ml-001"

        ext_metrics = client.get("/metrics", headers={"X-Forwarded-For": "203.0.113.5"})
        assert ext_metrics.status_code == 403

        ok_metrics = client.get("/metrics", headers={"X-Internal-Token": "secret-token"})
        assert ok_metrics.status_code == 200
        text = ok_metrics.text
        assert "ml_http_requests_total" in text
        assert "ml_prediction_duration_seconds_count" in text
        assert 'ml_active_model_info{model="demand_forecast"' in text
