"""Shared error-code catalog synced into ml-service by scripts/sync-shared.js (error_codes.json)."""

import json
from pathlib import Path
from typing import Any

_CATALOG_PATH = Path(__file__).with_name("error_codes.json")


def _load_known_codes() -> frozenset[str]:
    """Read the synced shared error-code catalog (scripts/sync-shared.js writes it)."""
    entries: list[dict[str, Any]] = json.loads(_CATALOG_PATH.read_text(encoding="utf-8"))
    return frozenset(str(entry["code"]) for entry in entries)


KNOWN_ERROR_CODES: frozenset[str] = _load_known_codes()


class UnknownErrorCodeError(ValueError):
    """Raised when an error code is missing from the shared catalog."""

    def __init__(self, code: str) -> None:
        super().__init__(f"Unknown error code: {code}")
        self.code = code


def assert_known_code(code: str) -> str:
    """Return ``code`` if it is catalogued, so ML codes cannot drift from shared/errorCodes.js."""
    if code not in KNOWN_ERROR_CODES:
        raise UnknownErrorCodeError(code)
    return code
