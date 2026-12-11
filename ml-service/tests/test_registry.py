import json
from pathlib import Path
import pytest
from sklearn.dummy import DummyRegressor

from app.registry import ModelRegistry, RegistryCasError, RegistryIntegrityError


def test_registry_save_verify_cas_and_rollback(tmp_path: Path):
    registry = ModelRegistry(tmp_path)
    model_v1 = DummyRegressor(strategy="mean").fit([[1], [2]], [10, 20])
    model_v2 = DummyRegressor(strategy="median").fit([[1], [2]], [15, 25])

    meta1 = registry.save_version(
        model_name="demand_forecast",
        version="v1",
        artifact=model_v1,
        metadata={"algorithm": "dummy_v1", "metrics": {"rmse": 5.0}},
    )
    assert meta1["sha256"]

    # Promote v1 with expected_cas_seq=0
    ptr1 = registry.promote_cas("demand_forecast", "v1", expected_cas_seq=0)
    assert ptr1["active_version"] == "v1"
    assert ptr1["cas_seq"] == 1

    # Stale CAS fails
    registry.save_version(
        model_name="demand_forecast",
        version="v2",
        artifact=model_v2,
        metadata={"algorithm": "dummy_v2", "metrics": {"rmse": 4.0}},
    )
    with pytest.raises(RegistryCasError):
        registry.promote_cas("demand_forecast", "v2", expected_cas_seq=0)

    # Correct CAS succeeds
    ptr2 = registry.promote_cas("demand_forecast", "v2", expected_cas_seq=1)
    assert ptr2["active_version"] == "v2"
    assert ptr2["previous_version"] == "v1"

    loaded_artifact, loaded_meta = registry.load_active("demand_forecast")
    assert loaded_meta["version"] == "v2"
    assert loaded_artifact.predict([[1]])[0] == 20.0

    # Rollback to v1
    ptr_rb = registry.rollback("demand_forecast", expected_cas_seq=2)
    assert ptr_rb["active_version"] == "v1"
    _, rb_meta = registry.load_active("demand_forecast")
    assert rb_meta["version"] == "v1"


def test_registry_detects_tampered_and_missing_artifact(tmp_path: Path):
    registry = ModelRegistry(tmp_path)
    model = DummyRegressor(strategy="mean").fit([[1], [2]], [10, 20])
    registry.save_version(
        model_name="demand_forecast",
        version="v1",
        artifact=model,
        metadata={"algorithm": "dummy", "metrics": {"rmse": 1.0}},
    )
    registry.promote_cas("demand_forecast", "v1", expected_cas_seq=0)

    # Tamper with artifact bytes
    artifact_path = tmp_path / "demand_forecast" / "versions" / "v1" / "artifact.pkl"
    artifact_path.write_bytes(b"corrupted-model-bytes")

    with pytest.raises(RegistryIntegrityError, match="SHA-256 mismatch"):
        registry.load_active("demand_forecast")

    # Remove artifact completely
    artifact_path.unlink()
    with pytest.raises(RegistryIntegrityError, match="Missing model artifact"):
        registry.load_active("demand_forecast")


def test_registry_refuses_corrupt_active_pointer(tmp_path: Path):
    registry = ModelRegistry(tmp_path)
    model_dir = tmp_path / "demand_forecast"
    model_dir.mkdir(parents=True)
    (model_dir / "active.json").write_text(json.dumps({"active_version": "missing_v", "cas_seq": 1}))

    with pytest.raises(RegistryIntegrityError):
        registry.load_active("demand_forecast")

