"""The ML service's /metrics takes METRICS_TOKEN only, never the internal API token."""

from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.test_api import seed_all_three_models

INTERNAL = "internal-token-for-the-api"
METRICS = "metrics-scrape-token-0123456789"


def _client(tmp_path: Path, metrics_token: str) -> TestClient:
    seed_all_three_models(tmp_path)
    settings = Settings(
        ML_REGISTRY_DIR=str(tmp_path), ML_INTERNAL_TOKEN=INTERNAL, METRICS_TOKEN=metrics_token
    )
    return TestClient(create_app(settings))


def test_metrics_token_is_required_once_configured(tmp_path: Path) -> None:
    with _client(tmp_path, METRICS) as client:
        assert client.get("/metrics").status_code == 403  # no loopback bypass once a token is set
        assert client.get("/metrics", headers={"X-Internal-Token": INTERNAL}).status_code == 403
        assert client.get("/metrics", headers={"X-Metrics-Token": INTERNAL}).status_code == 403
        assert client.get("/metrics", headers={"X-Metrics-Token": METRICS + "x"}).status_code == 403
        ok = client.get("/metrics", headers={"X-Metrics-Token": METRICS})
        assert ok.status_code == 200
        assert "ml_http_requests_total" in ok.text
        bearer = client.get("/metrics", headers={"Authorization": f"Bearer {METRICS}"})
        assert bearer.status_code == 200


def test_without_a_metrics_token_only_local_callers_scrape(tmp_path: Path) -> None:
    with _client(tmp_path, "") as client:
        assert client.get("/metrics").status_code == 200
        assert client.get("/metrics", headers={"X-Forwarded-For": "203.0.113.5"}).status_code == 403
        # A scrape token cannot be checked when none is configured, so it is refused.
        assert client.get("/metrics", headers={"X-Metrics-Token": METRICS}).status_code == 403
