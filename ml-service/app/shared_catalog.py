"""Locate the repository's shared/ directory, the single source of cross-service catalogs.

In the repo it sits beside ml-service/; in the Docker image the build copies it to /shared. Tools
that run tests from a copied tree (mutmut's mutants/) sit one level deeper, so the directory is
found by walking up from this file. SCX_SHARED_DIR overrides the search.
"""

import json
import os
from pathlib import Path
from typing import Any

_MARKER = "errorCodes.json"


class SharedDirNotFoundError(FileNotFoundError):
    """Raised when no ancestor of this module has a shared/ directory with the catalog."""

    def __init__(self, start: Path) -> None:
        super().__init__(f"No shared/{_MARKER} above {start}; set SCX_SHARED_DIR")


def shared_dir() -> Path:
    """Return the shared/ directory holding errorCodes.json and mlModelNames.json."""
    override = os.environ.get("SCX_SHARED_DIR")
    if override:
        return Path(override)
    here = Path(__file__).resolve()
    for ancestor in here.parents:
        candidate = ancestor / "shared"
        if (candidate / _MARKER).is_file():
            return candidate
    raise SharedDirNotFoundError(here)


def load_shared_json(name: str) -> Any:
    """Parse one JSON file from shared/."""
    return json.loads((shared_dir() / name).read_text(encoding="utf-8"))
