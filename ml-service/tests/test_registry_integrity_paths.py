"""Registry integrity failure paths: every refusal to load a model is explicit and typed."""

import json
from pathlib import Path

import numpy as np
import pytest
from sklearn.dummy import DummyRegressor

from app.exceptions import (
    DetectorNotFittedError,
    MlServiceError,
    ModelUnavailableError,
)
from app.models.robust_zscore import RobustZScoreAnomalyDetector
from app.models.seasonal_naive import SeasonalNaiveRegressor
from app.registry import ModelRegistry, RegistryIntegrityError


def _saved(tmp_path: Path) -> ModelRegistry:
    registry = ModelRegistry(tmp_path)
    model = DummyRegressor(strategy="mean").fit([[1], [2]], [10, 20])
    registry.save_version(model_name="m", version="v1", artifact=model, metadata={"algorithm": "dummy"})
    return registry


def test_load_active_without_promotion_refuses(tmp_path: Path) -> None:
    registry = _saved(tmp_path)
    assert registry.get_pointer("m")["active_version"] is None
    with pytest.raises(RegistryIntegrityError, match="active"):
        registry.load_active("m")


def test_corrupt_pointer_is_reported(tmp_path: Path) -> None:
    registry = _saved(tmp_path)
    registry.promote_cas("m", "v1", expected_cas_seq=0)
    (tmp_path / "m" / "active.json").write_text("{not json", encoding="utf-8")
    with pytest.raises(RegistryIntegrityError, match="Corrupt active pointer for m"):
        registry.get_pointer("m")


def test_pointer_that_is_not_an_object_is_corrupt(tmp_path: Path) -> None:
    registry = _saved(tmp_path)
    (tmp_path / "m" / "active.json").write_text("[1, 2]", encoding="utf-8")
    with pytest.raises(RegistryIntegrityError, match="Corrupt active pointer"):
        registry.get_pointer("m")


def test_missing_metadata_is_reported(tmp_path: Path) -> None:
    registry = _saved(tmp_path)
    (tmp_path / "m" / "versions" / "v1" / "metadata.json").unlink()
    with pytest.raises(RegistryIntegrityError, match="Missing model metadata"):
        registry.verify_version("m", "v1")


def test_corrupt_metadata_is_reported(tmp_path: Path) -> None:
    registry = _saved(tmp_path)
    (tmp_path / "m" / "versions" / "v1" / "metadata.json").write_text("{", encoding="utf-8")
    with pytest.raises(RegistryIntegrityError, match="Corrupt metadata JSON for m:v1"):
        registry.verify_version("m", "v1")


def test_metadata_without_sha256_is_refused(tmp_path: Path) -> None:
    registry = _saved(tmp_path)
    meta_path = tmp_path / "m" / "versions" / "v1" / "metadata.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    del meta["sha256"]
    meta_path.write_text(json.dumps(meta), encoding="utf-8")
    with pytest.raises(RegistryIntegrityError, match="Missing sha256 in metadata for m:v1") as exc:
        registry.verify_version("m", "v1")
    assert exc.value.details == {"model": "m", "version": "v1"}
    assert exc.value.code == "ML_REGISTRY_INTEGRITY"
    assert exc.value.status_code == 500


def test_tampered_artifact_is_never_unpickled(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    registry = _saved(tmp_path)
    registry.promote_cas("m", "v1", expected_cas_seq=0)
    artifact = tmp_path / "m" / "versions" / "v1" / "artifact.pkl"
    artifact.write_bytes(artifact.read_bytes() + b"tampered")

    def _forbidden(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("pickle.load must not run on an unverified artifact")

    monkeypatch.setattr("app.registry.pickle.load", _forbidden)
    with pytest.raises(RegistryIntegrityError, match="SHA-256 mismatch"):
        registry.load_active("m")


def test_rollback_without_previous_version_refuses(tmp_path: Path) -> None:
    registry = _saved(tmp_path)
    registry.promote_cas("m", "v1", expected_cas_seq=0)
    with pytest.raises(RegistryIntegrityError, match="No previous version available to rollback for m"):
        registry.rollback("m", expected_cas_seq=1)


def test_service_error_overrides_code_and_status_per_instance() -> None:
    err = MlServiceError("boom", code="NOT_FOUND", status_code=404, details={"k": 1})
    assert (err.code, err.status_code, err.details, err.message) == ("NOT_FOUND", 404, {"k": 1}, "boom")
    default = MlServiceError("plain")
    assert (default.code, default.status_code, default.details) == ("ML_INTERNAL_ERROR", 500, {})


def test_model_unavailable_and_unfitted_errors_carry_codes() -> None:
    unavailable = ModelUnavailableError.for_model("delivery_delay")
    assert (unavailable.code, unavailable.status_code) == ("ML_MODEL_UNAVAILABLE", 503)
    assert unavailable.details == {"model": "delivery_delay"}
    with pytest.raises(DetectorNotFittedError, match="fitted before scoring"):
        RobustZScoreAnomalyDetector().modified_z_scores([[1.0]])


def test_seasonal_naive_uses_lag_column_and_falls_back_to_training_mean() -> None:
    model = SeasonalNaiveRegressor(lag_col_index=1).fit(np.zeros((3, 2)), [2.0, 4.0, 6.0])
    assert model.fallback_mean_ == 4.0
    preds = model.predict([[9.0, 5.0], [9.0, np.nan], [9.0, -3.0]])
    assert preds.tolist() == [5.0, 4.0, 0.0]


def test_seasonal_naive_with_no_targets_falls_back_to_zero() -> None:
    model = SeasonalNaiveRegressor().fit(np.zeros((0, 5)), [])
    assert model.fallback_mean_ == 0.0
    assert model.predict([[0, 0, 0, 0, np.nan]]).tolist() == [0.0]
