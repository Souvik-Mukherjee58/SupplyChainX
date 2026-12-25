"""J5 / audit-1 F12: the ML metrics' path label is the matched route, not the raw URL path, so
unmatched requests cannot grow the label set, and label values are escaped so a quote in a path
cannot break the text exposition."""

import re
import uuid
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.observability import MlMetricsStore
from tests.test_api import seed_all_three_models

# One sample line of the text format: name, optional {label="value",...}, then the value. A label
# value is any run of characters other than a quote, backslash or newline, or a backslash escape.
_SAMPLE = re.compile(r'^[a-zA-Z_:][a-zA-Z0-9_:]*(\{([a-zA-Z_]+="([^"\\\n]|\\.)*",?)*\})? \S+$')


def _client(tmp_path: Path) -> TestClient:
    seed_all_three_models(tmp_path)
    settings = Settings(ML_REGISTRY_DIR=str(tmp_path), ML_INTERNAL_TOKEN="t", METRICS_TOKEN="")
    return TestClient(create_app(settings))


def test_unmatched_paths_share_one_label(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        tokens = [uuid.uuid4().hex for _ in range(8)]
        for token in tokens:
            client.get(f"/x/{token}")
        body = client.get("/metrics").text
        assert not any(token in body for token in tokens)
        assert 'path="unmatched"' in body


def test_a_quote_in_the_path_does_not_break_the_exposition(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        client.get("/a%22b")
        body = client.get("/metrics").text
        for line in body.splitlines():
            if line and not line.startswith("#"):
                assert _SAMPLE.match(line), line


def test_label_values_are_escaped() -> None:
    store = MlMetricsStore()
    store.record_http('GE"T', "p\\a\nth", 200)
    lines = [ln for ln in store.render_prometheus({}).splitlines() if ln.startswith("ml_http_req")]
    assert lines == [r'ml_http_requests_total{method="GE\"T",path="p\\a\nth",status_code="200"} 1']
