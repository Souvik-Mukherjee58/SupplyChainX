"""Registry locking and immutability errors (H5 / audit A16).

A promotion reads, compares and writes the active pointer while holding a lock file created
with O_CREAT | O_EXCL, which is atomic on every platform the service runs on. A lock left by a
crashed process is removed once it is older than LOCK_STALE_S.
"""

import os
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from app.exceptions import RegistryCasError, RegistryIntegrityError

LOCK_TIMEOUT_S = 10.0
# A lock older than this was left by a crashed process (a promotion takes milliseconds).
LOCK_STALE_S = 60.0


class RegistryVersionExistsError(RegistryIntegrityError):
    """A version that already exists may not be written again: versions are immutable."""

    @classmethod
    def for_version(cls, model_name: str, version: str) -> "RegistryVersionExistsError":
        """Construct the error for one model version."""
        return cls(
            f"{model_name} version {version} already exists; versions are immutable",
            details={"model": model_name, "version": version},
        )


class RegistryLockTimeoutError(RegistryCasError):
    """Another promotion held the model's pointer lock for longer than the timeout."""

    @classmethod
    def for_model(cls, model_name: str) -> "RegistryLockTimeoutError":
        """Construct the error for one model."""
        return cls(
            f"Timed out waiting for the {model_name} pointer lock",
            details={"model": model_name},
        )


def _try_lock(lock_path: Path) -> int | None:
    """Create the lock file exclusively: its descriptor, or None if another holder has it."""
    try:
        return os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        try:
            if time.time() - lock_path.stat().st_mtime > LOCK_STALE_S:
                lock_path.unlink(missing_ok=True)
        except FileNotFoundError:
            pass
        return None


@contextmanager
def exclusive_lock(lock_path: Path, model_name: str) -> Iterator[None]:
    """Hold `lock_path` exclusively; wait up to LOCK_TIMEOUT_S for another holder to finish."""
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + LOCK_TIMEOUT_S
    fd = _try_lock(lock_path)
    while fd is None:
        if time.monotonic() > deadline:
            raise RegistryLockTimeoutError.for_model(model_name)
        time.sleep(0.01)
        fd = _try_lock(lock_path)
    try:
        yield
    finally:
        os.close(fd)
        lock_path.unlink(missing_ok=True)
