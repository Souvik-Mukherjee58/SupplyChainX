"""Model registry with SHA-256 verification, atomic CAS pointers, and rollback.

Promotion reads, compares and writes the active pointer under an exclusive lock file, so two
concurrent promotions from one sequence cannot both succeed (H5 / audit A16). Versions are
immutable: saving a version that exists is refused.
"""

import hashlib
import json
import os
import pickle
import shutil
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.exceptions import RegistryCasError, RegistryIntegrityError
from app.registry_lock import (
    RegistryLockTimeoutError,
    RegistryVersionExistsError,
    exclusive_lock,
)

__all__ = [
    "ModelRegistry",
    "RegistryCasError",
    "RegistryIntegrityError",
    "RegistryLockTimeoutError",
    "RegistryVersionExistsError",
    "sha256_file",
]


def sha256_file(path: Path) -> str:
    """Compute hex SHA-256 checksum for an artifact binary file."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=".tmp_", suffix=".json")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=2, sort_keys=True)
        tmp_path.replace(path)
    except (OSError, TypeError, ValueError):
        tmp_path.unlink(missing_ok=True)
        raise


def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=".tmp_", suffix=".bin")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        tmp_path.replace(path)
    except OSError:
        tmp_path.unlink(missing_ok=True)
        raise


def _load_json_dict(path: Path) -> dict[str, Any]:
    raw: Any = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise TypeError
    return {str(key): val for key, val in raw.items()}


class ModelRegistry:
    """Content-addressed local artifact registry with compare-and-swap active pointers."""

    def __init__(self, base_dir: str | Path) -> None:
        self.base_dir = Path(base_dir)

    def _model_dir(self, model_name: str) -> Path:
        return self.base_dir / model_name

    def _version_dir(self, model_name: str, version: str) -> Path:
        return self._model_dir(model_name) / "versions" / version

    def _pointer_path(self, model_name: str) -> Path:
        return self._model_dir(model_name) / "active.json"

    @contextmanager
    def pointer_lock(self, model_name: str) -> Iterator[None]:
        """Hold the model's exclusive pointer lock (a file created with O_EXCL)."""
        with exclusive_lock(self._model_dir(model_name) / "active.lock", model_name):
            yield

    def get_pointer(self, model_name: str) -> dict[str, Any]:
        """Read the current active version pointer metadata for a model."""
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
            return _load_json_dict(pointer_path)
        except (OSError, json.JSONDecodeError, TypeError) as exc:
            raise RegistryIntegrityError.corrupt_pointer(model_name) from exc

    def save_version(
        self,
        model_name: str,
        version: str,
        artifact: Any,
        metadata: dict[str, Any],
    ) -> dict[str, Any]:
        """Persist a new version's artifact and its SHA-256 manifest; an existing one is refused.

        Everything is written into a private temporary directory first, which is then renamed to
        the version's name in one step (review R12): a save that fails part way leaves no version
        behind, and of two concurrent saves of one version exactly one rename succeeds.
        """
        version_dir = self._version_dir(model_name, version)
        version_dir.parent.mkdir(parents=True, exist_ok=True)
        if version_dir.exists():
            raise RegistryVersionExistsError.for_version(model_name, version)
        staging = Path(tempfile.mkdtemp(dir=str(version_dir.parent), prefix=f".tmp_{version}_"))
        try:
            full_meta = self._write_version_files(staging, model_name, version, artifact, metadata)
            try:
                staging.rename(version_dir)
            except OSError as exc:
                raise RegistryVersionExistsError.for_version(model_name, version) from exc
        except BaseException:
            shutil.rmtree(staging, ignore_errors=True)
            raise
        return full_meta

    @staticmethod
    def _write_version_files(
        target: Path, model_name: str, version: str, artifact: Any, metadata: dict[str, Any]
    ) -> dict[str, Any]:
        """Write the artifact and its manifest (with the artifact's SHA-256) into `target`."""
        artifact_path = target / "artifact.pkl"
        raw_bytes = pickle.dumps(artifact, protocol=pickle.HIGHEST_PROTOCOL)
        _atomic_write_bytes(artifact_path, raw_bytes)
        full_meta: dict[str, Any] = {
            **metadata,
            "model_name": model_name,
            "version": version,
            "sha256": sha256_file(artifact_path),
            "created_at": datetime.now(UTC).isoformat(),
        }
        _atomic_write_json(target / "metadata.json", full_meta)
        return full_meta

    def verify_version(self, model_name: str, version: str) -> dict[str, Any]:
        """Verify that artifact binary exists and matches recorded SHA-256."""
        version_dir = self._version_dir(model_name, version)
        artifact_path = version_dir / "artifact.pkl"
        meta_path = version_dir / "metadata.json"

        if not artifact_path.exists():
            raise RegistryIntegrityError.missing_artifact(artifact_path)
        if not meta_path.exists():
            raise RegistryIntegrityError.missing_metadata(meta_path)

        try:
            meta = _load_json_dict(meta_path)
        except (OSError, json.JSONDecodeError, TypeError) as exc:
            raise RegistryIntegrityError.corrupt_metadata(model_name, version) from exc

        expected_hash = meta.get("sha256")
        if not isinstance(expected_hash, str) or not expected_hash:
            raise RegistryIntegrityError.missing_sha256(model_name, version)

        actual_hash = sha256_file(artifact_path)
        if actual_hash != expected_hash:
            raise RegistryIntegrityError.sha256_mismatch(
                model_name, version, expected_hash, actual_hash
            )
        return meta

    def promote_cas(
        self,
        model_name: str,
        version: str,
        expected_cas_seq: int,
    ) -> dict[str, Any]:
        """Verify a version and promote it when cas_seq matches, under the pointer lock."""
        self.verify_version(model_name, version)
        with self.pointer_lock(model_name):
            current = self.get_pointer(model_name)
            found_seq = current.get("cas_seq", 0)
            if found_seq != expected_cas_seq:
                raise RegistryCasError.sequence_mismatch(model_name, expected_cas_seq, found_seq)

            next_pointer: dict[str, Any] = {
                "model_name": model_name,
                "active_version": version,
                "previous_version": current.get("active_version"),
                "cas_seq": expected_cas_seq + 1,
                "updated_at": datetime.now(UTC).isoformat(),
            }
            _atomic_write_json(self._pointer_path(model_name), next_pointer)
            return next_pointer

    def rollback(self, model_name: str, expected_cas_seq: int) -> dict[str, Any]:
        """Atomically revert the active pointer to the recorded previous version."""
        current = self.get_pointer(model_name)
        prev = current.get("previous_version")
        if not isinstance(prev, str) or not prev:
            raise RegistryIntegrityError.no_previous_version(model_name)
        return self.promote_cas(model_name, prev, expected_cas_seq=expected_cas_seq)

    def load_active(self, model_name: str) -> tuple[Any, dict[str, Any]]:
        """Verify and load the active serialized model artifact and metadata."""
        pointer = self.get_pointer(model_name)
        active_version = pointer.get("active_version")
        if not isinstance(active_version, str) or not active_version:
            raise RegistryIntegrityError.no_active_version(model_name)

        meta = self.verify_version(model_name, active_version)
        artifact_path = self._version_dir(model_name, active_version) / "artifact.pkl"
        with artifact_path.open("rb") as handle:
            artifact = pickle.load(handle)
        return artifact, meta
