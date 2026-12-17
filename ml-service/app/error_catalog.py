"""Error-code catalog read from shared/errorCodes.json, which backend and frontend also import."""

from typing import Any

from app.shared_catalog import load_shared_json


def _load_known_codes() -> frozenset[str]:
    """Read the code names from shared/errorCodes.json."""
    entries: list[dict[str, Any]] = load_shared_json("errorCodes.json")
    return frozenset(str(entry["code"]) for entry in entries)


KNOWN_ERROR_CODES: frozenset[str] = _load_known_codes()


class UnknownErrorCodeError(ValueError):
    """Raised when an error code is missing from the shared catalog."""

    def __init__(self, code: str) -> None:
        super().__init__(f"Unknown error code: {code}")
        self.code = code


def assert_known_code(code: str) -> str:
    """Return ``code`` if it is catalogued, so ML codes cannot drift from shared/errorCodes.json."""
    if code not in KNOWN_ERROR_CODES:
        raise UnknownErrorCodeError(code)
    return code
