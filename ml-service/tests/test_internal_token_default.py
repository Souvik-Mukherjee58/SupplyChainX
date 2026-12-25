"""J5 / audit-1 F25: the ML service has no built-in internal token. Without ML_INTERNAL_TOKEN it
refuses every inference call, instead of accepting a token anyone can read in the repository."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.test_api import seed_all_three_models

PUBLIC_DEFAULT = "dev-internal-ml-token"
BODY = {"sku": "SKU-1", "horizonDays": 7, "history": []}


def test_no_token_is_configured_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ML_INTERNAL_TOKEN", raising=False)
    monkeypatch.delenv("ml_internal_token", raising=False)
    assert Settings().ml_internal_token == ""


def test_without_a_configured_token_every_call_is_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("ML_INTERNAL_TOKEN", raising=False)
    seed_all_three_models(tmp_path)
    with TestClient(create_app(Settings(ML_REGISTRY_DIR=str(tmp_path)))) as client:
        for token in (PUBLIC_DEFAULT, ""):
            res = client.post("/forecast", json=BODY, headers={"X-Internal-Token": token})
            assert res.status_code == 401
