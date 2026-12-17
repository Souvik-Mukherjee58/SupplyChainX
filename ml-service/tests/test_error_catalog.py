"""Prove ML error codes come from shared/errorCodes.json, the one catalog every service reads."""

import json
import re
from pathlib import Path

import pytest

from app import exceptions, inference, shared_catalog
from app.exceptions import KNOWN_ERROR_CODES, MlServiceError, assert_known_code

APP_DIR = Path(__file__).resolve().parents[1] / "app"
SHARED_DIR = Path(__file__).resolve().parents[2] / "shared"


def _all_subclasses(cls: type) -> list[type]:
    found: list[type] = []
    for sub in cls.__subclasses__():
        found.append(sub)
        found.extend(_all_subclasses(sub))
    return found


def test_known_codes_are_exactly_the_shared_json_codes() -> None:
    shared = json.loads((SHARED_DIR / "errorCodes.json").read_text("utf-8"))
    assert {entry["code"] for entry in shared} == KNOWN_ERROR_CODES
    assert len(KNOWN_ERROR_CODES) == len(shared)


def test_no_catalog_copy_lives_inside_ml_service() -> None:
    copies = [p.name for p in APP_DIR.glob("**/*.json") if "error" in p.name.lower()]
    assert copies == []


def test_model_names_come_from_shared_json() -> None:
    names = json.loads((SHARED_DIR / "mlModelNames.json").read_text("utf-8"))
    assert inference.MODEL_NAMES == tuple(names)


def test_shared_dir_env_override(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    (tmp_path / "x.json").write_text('["a"]', encoding="utf-8")
    monkeypatch.setenv("SCX_SHARED_DIR", str(tmp_path))
    assert shared_catalog.shared_dir() == tmp_path
    assert shared_catalog.load_shared_json("x.json") == ["a"]
    monkeypatch.delenv("SCX_SHARED_DIR")
    assert shared_catalog.shared_dir() == SHARED_DIR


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

        type("_Rogue", (MlServiceError,), {"code": "NOT_IN_CATALOG"})

    assert exceptions.KNOWN_ERROR_CODES is KNOWN_ERROR_CODES


def test_shared_dir_search_fails_loudly_without_catalog(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("SCX_SHARED_DIR", raising=False)
    monkeypatch.setattr(shared_catalog, "_MARKER", "no-such-catalog.json")
    with pytest.raises(shared_catalog.SharedDirNotFoundError, match="set SCX_SHARED_DIR"):
        shared_catalog.shared_dir()
