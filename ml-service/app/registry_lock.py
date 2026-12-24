"""Registry locking and immutability errors (H5 / audit A16, review R11).

A promotion reads, compares and writes the active pointer while holding an OS advisory lock on
`active.lock` (flock on Linux, LockFile via msvcrt on Windows). The operating system releases it
when the holder's file closes, including when the process dies, so there is no stale lock to
detect and nothing ever deletes another holder's lock. The lock file itself stays on disk.
"""

import os
import sys
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from app.exceptions import RegistryCasError, RegistryIntegrityError

LOCK_TIMEOUT_S = 10.0

if sys.platform == "win32":
    import msvcrt

    def _os_lock(fd: int, unlock: bool = False) -> None:
        msvcrt.locking(fd, msvcrt.LK_UNLCK if unlock else msvcrt.LK_NBLCK, 1)

else:
    import fcntl

    def _os_lock(fd: int, unlock: bool = False) -> None:
        fcntl.flock(fd, fcntl.LOCK_UN if unlock else fcntl.LOCK_EX | fcntl.LOCK_NB)


def _try_os_lock(fd: int) -> bool:
    """Take the OS lock on the file's first byte without waiting; False if another holder has it."""
    try:
        os.lseek(fd, 0, os.SEEK_SET)
        _os_lock(fd)
    except OSError:
        return False
    return True


def _os_unlock(fd: int) -> None:
    os.lseek(fd, 0, os.SEEK_SET)
    _os_lock(fd, unlock=True)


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


@contextmanager
def exclusive_lock(lock_path: Path, model_name: str) -> Iterator[None]:
    """Hold the OS lock on `lock_path`; wait up to LOCK_TIMEOUT_S for another holder to finish."""
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(lock_path, os.O_CREAT | os.O_RDWR)
    try:
        deadline = time.monotonic() + LOCK_TIMEOUT_S
        while not _try_os_lock(fd):
            if time.monotonic() > deadline:
                raise RegistryLockTimeoutError.for_model(model_name)
            time.sleep(0.01)
        try:
            yield
        finally:
            _os_unlock(fd)
    finally:
        os.close(fd)
