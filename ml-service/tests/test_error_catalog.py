"""Prove ML error codes come from the shared catalog synced into app/error_codes.json."""

import json
import re
from pathlib import Path

import pytest

from app import exceptions
from app.exceptions import KNOWN_ERROR_CODES, MlServiceError, assert_known_code

APP_DIR = Path(__file__).resolve().parents[1] / "app"
SHARED_CATALOG = Path(__file__).resolve().parents[2] / "shared" / "errorCodes.js"


def _all_subclasses(cls: type) -> list[type]:
    found: list[type] = []
    for sub in cls.__subclasses__():
        found.append(sub)
        found.extend(_all_subclasses(sub))
    return found


def test_synced_json_matches_shared_catalog_codes() -> None:
    shared_codes = set(re.findall(r"code: '([A-Z][A-Z0-9_]+)'", SHARED_CATALOG.read_text("utf-8")))
    synced = json.loads((APP_DIR / "error_codes.json").read_text("utf-8"))
    assert {entry["code"] for entry in synced} == shared_codes


def test_every_exception_class_code_is_catalogued() -> None:
    classes = [MlServiceError, *_all_subclasses(MlServiceError)]
    assert len(classes) > 1
    for cls in classes:
        assert cls.code in KNOWN_ERROR_CODES, cls.__name__


def test_every_literal_code_in_app_is_catalogued() -> None:
    literals: set[str] = set()
    for path in APP_DIR.glob("**/*.py"):
        literals.update(re.findall(r'\bcode(?::\s*str)?\s*=\s*"([A-Z][A-Z0-9_]+)"', path.read_text("utf-8")))
    assert literals
    assert literals <= KNOWN_ERROR_CODES


def test_http_exception_codes_for_starlette_defaults_are_catalogued() -> None:
    assert {"HTTP_404", "HTTP_405"} <= KNOWN_ERROR_CODES


def test_assert_known_code_rejects_unknown() -> None:
    assert assert_known_code("NOT_FOUND") == "NOT_FOUND"
    with pytest.raises(ValueError, match="Unknown error code: NOPE"):
        assert_known_code("NOPE")


def test_subclass_with_uncatalogued_code_fails_at_definition() -> None:
    with pytest.raises(ValueError, match="Unknown error code: NOT_IN_CATALOG"):

        class _Rogue(MlServiceError):  # pyright: ignore[reportUnusedClass]
            code = "NOT_IN_CATALOG"

    assert exceptions.KNOWN_ERROR_CODES is KNOWN_ERROR_CODES
