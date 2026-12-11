import hashlib
import json
import os
import pickle
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


class RegistryIntegrityError(RuntimeError):
    """Raised when a model artifact is missing, tampered with, or corrupted."""


class RegistryCasError(RuntimeError):
    """Raised when compare-and-swap fails due to concurrent active pointer update."""


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=".tmp_", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2, sort_keys=True)
        os.replace(tmp_name, path)
    except Exception:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=".tmp_", suffix=".bin")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp_name, path)
    except Exception:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise


class ModelRegistry:
    def __init__(self, base_dir: str | Path):
        self.base_dir = Path(base_dir)

    def _model_dir(self, model_name: str) -> Path:
        return self.base_dir / model_name

    def _version_dir(self, model_name: str, version: str) -> Path:
        return self._model_dir(model_name) / "versions" / version

    def _pointer_path(self, model_name: str) -> Path:
        return self._model_dir(model_name) / "active.json"

    def get_pointer(self, model_name: str) -> dict[str, Any]:
        pointer_path = self._pointer_path(model_name)
        if not pointer_path.exists():
            return {
                "model_name": model_name,
                "active_version": None,
                "previous_version": None,
                "cas_seq": 0,
                "updated_at": None,
            }
        try:
            return json.loads(pointer_path.read_text(encoding="utf-8"))
        except Exception as exc:
            raise RegistryIntegrityError(f"Corrupt active pointer for {model_name}") from exc

    def save_version(
        self,
        model_name: str,
        version: str,
        artifact: Any,
        metadata: dict[str, Any],
    ) -> dict[str, Any]:
        version_dir = self._version_dir(model_name, version)
        artifact_path = version_dir / "artifact.pkl"
        meta_path = version_dir / "metadata.json"

        raw_bytes = pickle.dumps(artifact, protocol=pickle.HIGHEST_PROTOCOL)
        _atomic_write_bytes(artifact_path, raw_bytes)
        checksum = sha256_file(artifact_path)

        full_meta = {
            **metadata,
            "model_name": model_name,
            "version": version,
            "sha256": checksum,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        _atomic_write_json(meta_path, full_meta)
        return full_meta

    def verify_version(self, model_name: str, version: str) -> dict[str, Any]:
        version_dir = self._version_dir(model_name, version)
        artifact_path = version_dir / "artifact.pkl"
        meta_path = version_dir / "metadata.json"

        if not artifact_path.exists():
            raise RegistryIntegrityError(f"Missing model artifact: {artifact_path}")
        if not meta_path.exists():
            raise RegistryIntegrityError(f"Missing model metadata: {meta_path}")

        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        expected_hash = meta.get("sha256")
        if not expected_hash:
            raise RegistryIntegrityError(f"Missing sha256 in metadata for {model_name}:{version}")

        actual_hash = sha256_file(artifact_path)
        if actual_hash != expected_hash:
            raise RegistryIntegrityError(
                f"SHA-256 mismatch for {model_name}:{version} (expected {expected_hash}, got {actual_hash})"
            )
        return meta

    def promote_cas(
        self,
        model_name: str,
        version: str,
        expected_cas_seq: int,
    ) -> dict[str, Any]:
        self.verify_version(model_name, version)
        current = self.get_pointer(model_name)
        if current.get("cas_seq", 0) != expected_cas_seq:
            raise RegistryCasError(
                f"CAS conflict for {model_name}: expected seq {expected_cas_seq}, found {current.get('cas_seq')}"
            )

        next_pointer = {
            "model_name": model_name,
            "active_version": version,
            "previous_version": current.get("active_version"),
            "cas_seq": expected_cas_seq + 1,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        _atomic_write_json(self._pointer_path(model_name), next_pointer)
        return next_pointer

    def rollback(self, model_name: str, expected_cas_seq: int) -> dict[str, Any]:
        current = self.get_pointer(model_name)
        prev = current.get("previous_version")
        if not prev:
            raise RegistryIntegrityError(f"No previous version available to rollback for {model_name}")
        return self.promote_cas(model_name, prev, expected_cas_seq=expected_cas_seq)

    def load_active(self, model_name: str) -> tuple[Any, dict[str, Any]]:
        pointer = self.get_pointer(model_name)
        active_version = pointer.get("active_version")
        if not active_version:
            raise RegistryIntegrityError(f"No active model version configured for {model_name}")

        meta = self.verify_version(model_name, active_version)
        artifact_path = self._version_dir(model_name, active_version) / "artifact.pkl"
        with artifact_path.open("rb") as f:
            artifact = pickle.load(f)
        return artifact, meta

