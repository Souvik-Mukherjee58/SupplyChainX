"""J6 / audit-2 G14: an internal token header with non-ASCII characters is refused with 401, like
any wrong token, instead of crashing the comparison with a 500."""

from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.test_api import seed_all_three_models


def test_a_non_ascii_token_is_a_401(tmp_path: Path) -> None:
    seed_all_three_models(tmp_path)
    settings = Settings(ML_REGISTRY_DIR=str(tmp_path), ML_INTERNAL_TOKEN="secret-token")
    with TestClient(create_app(settings)) as client:
        res = client.post(
            "/forecast",
            json={"sku": "S", "horizonDays": 7, "history": []},
            headers={"X-Internal-Token": "sécret-token".encode()},
        )
        assert res.status_code == 401


def test_a_non_ascii_metrics_token_is_a_403(tmp_path: Path) -> None:
    seed_all_three_models(tmp_path)
    settings = Settings(
        ML_REGISTRY_DIR=str(tmp_path), ML_INTERNAL_TOKEN="secret-token", METRICS_TOKEN="m" * 20
    )
    with TestClient(create_app(settings)) as client:
        res = client.get("/metrics", headers={"X-Metrics-Token": "mé".encode()})
        assert res.status_code == 403
