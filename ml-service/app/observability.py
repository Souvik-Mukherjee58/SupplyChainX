"""Structured request tracing and Prometheus metrics exposition."""

import hmac
import ipaddress
import json
import logging
import threading
import time
import uuid
from typing import Any

from fastapi import FastAPI, Request, Response
from starlette.middleware.base import RequestResponseEndpoint

from app.config import Settings
from app.exceptions import AccessForbiddenError
from app.inference import ModelRegistryBundle

logger = logging.getLogger("supplychainx.ml")


def _label(value: object) -> str:
    """A Prometheus label value, escaped (F12): a quote or newline in it cannot end the sample."""
    return str(value).replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")


def _route_label(request: Request) -> str:
    """The matched route's template (F12), so the label set is bounded by the app's routes."""
    route = request.scope.get("route")
    path = getattr(route, "path", None)
    return path if isinstance(path, str) else "unmatched"


_BUCKETS = (0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0)


class MlMetricsStore:
    """Thread-safe dependency-free Prometheus text exposition store for ML service."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.http_total: dict[tuple[str, str, int], int] = {}
        self.http_errors: dict[tuple[str, str, int], int] = {}
        self.pred_hist: dict[tuple[str, str, str], dict[str, Any]] = {}

    def record_http(self, method: str, path: str, status_code: int) -> None:
        """Increment HTTP request and error counters."""
        with self._lock:
            key = (method, path, status_code)
            self.http_total[key] = self.http_total.get(key, 0) + 1
            if status_code >= 500:
                self.http_errors[key] = self.http_errors.get(key, 0) + 1

    def observe_prediction(
        self,
        model: str,
        version: str,
        outcome: str,
        duration_sec: float,
    ) -> None:
        """Record model prediction duration into latency histogram buckets."""
        with self._lock:
            key = (model, version, outcome)
            entry = self.pred_hist.setdefault(
                key,
                {"buckets": {b: 0 for b in _BUCKETS}, "count": 0, "sum": 0.0},
            )
            entry["count"] += 1
            entry["sum"] += duration_sec
            for b in _BUCKETS:
                if duration_sec <= b:
                    entry["buckets"][b] += 1

    def _render_http_lines(self) -> list[str]:
        lines: list[str] = [
            "# HELP ml_http_requests_total Total HTTP requests handled by ML service",
            "# TYPE ml_http_requests_total counter",
        ]
        for (method, path, code), val in sorted(self.http_total.items()):
            lines.append(
                f'ml_http_requests_total{{method="{_label(method)}",'
                f'path="{_label(path)}",status_code="{code}"}} {val}'
            )
        lines.extend(
            [
                "# HELP ml_http_errors_total Total 5xx errors in ML service",
                "# TYPE ml_http_errors_total counter",
            ]
        )
        for (method, path, code), val in sorted(self.http_errors.items()):
            lines.append(
                f'ml_http_errors_total{{method="{_label(method)}",'
                f'path="{_label(path)}",status_code="{code}"}} {val}'
            )
        return lines

    def _render_prediction_lines(self) -> list[str]:
        lines: list[str] = [
            "# HELP ml_prediction_duration_seconds ML prediction inference latency in seconds",
            "# TYPE ml_prediction_duration_seconds histogram",
        ]
        for (model, ver, out), entry in sorted(self.pred_hist.items()):
            lbl = f'model="{_label(model)}",version="{_label(ver)}",outcome="{_label(out)}"'
            for bucket in _BUCKETS:
                count = entry["buckets"][bucket]
                lines.append(
                    f'ml_prediction_duration_seconds_bucket{{{lbl},le="{bucket}"}} {count}'
                )
            lines.append(
                f'ml_prediction_duration_seconds_bucket{{{lbl},le="+Inf"}} {entry["count"]}'
            )
            lines.append(f"ml_prediction_duration_seconds_sum{{{lbl}}} {entry['sum']:.6f}")
            lines.append(f"ml_prediction_duration_seconds_count{{{lbl}}} {entry['count']}")
        return lines

    def render_prometheus(self, models_metadata: dict[str, dict[str, Any]]) -> str:
        """Render all HTTP, inference latency, and active model info metrics."""
        with self._lock:
            lines = self._render_http_lines()
            lines.extend(self._render_prediction_lines())

        lines.extend(
            [
                "# HELP ml_active_model_info Active model metadata",
                "# TYPE ml_active_model_info gauge",
            ]
        )
        for name, meta in sorted(models_metadata.items()):
            ver = meta.get("version", "unknown")
            algo = meta.get("algorithm", "unknown")
            is_base = str(bool(meta.get("is_baseline", False))).lower()
            lines.append(
                f'ml_active_model_info{{model="{_label(name)}",version="{_label(ver)}",'
                f'algorithm="{_label(algo)}",is_baseline="{is_base}"}} 1'
            )
        return "\n".join(lines) + "\n"


def _scrape_token(request: Request) -> str:
    """METRICS_TOKEN as sent by Prometheus: X-Metrics-Token or an Authorization Bearer header."""
    header = request.headers.get("x-metrics-token")
    if header:
        return header
    auth = request.headers.get("authorization", "")
    return auth[len("Bearer ") :] if auth.startswith("Bearer ") else ""


def _is_internal_caller(request: Request, metrics_token: str) -> bool:
    """Only METRICS_TOKEN opens /metrics, and once it is set it is always required."""
    provided = _scrape_token(request)
    if metrics_token:
        return bool(provided) and hmac.compare_digest(provided.encode(), metrics_token.encode())
    if provided or request.headers.get("x-forwarded-for"):
        return False
    host = request.client.host if request.client else ""
    if host in ("testclient", "localhost"):
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    return ip.is_loopback or ip.is_private


def install_observability(
    app: FastAPI,
    bundle: ModelRegistryBundle,
    settings: Settings,
) -> MlMetricsStore:
    """Attach request tracing middleware and internal Prometheus /metrics endpoint."""
    store = MlMetricsStore()

    @app.middleware("http")
    async def request_tracing_middleware(
        request: Request,
        call_next: RequestResponseEndpoint,
    ) -> Response:
        req_id = request.headers.get("x-request-id") or str(uuid.uuid4())
        start = time.perf_counter()
        response = await call_next(request)
        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        response.headers["X-Request-Id"] = req_id
        if request.url.path != "/metrics":
            store.record_http(request.method, _route_label(request), response.status_code)
        logger.info(
            json.dumps(
                {
                    "requestId": req_id,
                    "method": request.method,
                    "path": request.url.path,
                    "status": response.status_code,
                    "durationMs": duration_ms,
                }
            )
        )
        return response

    @app.get("/metrics")
    def metrics(request: Request) -> Response:
        if not _is_internal_caller(request, settings.metrics_token):
            raise AccessForbiddenError.internal_only()
        body = store.render_prometheus(bundle.snapshot_metadata())
        return Response(content=body, media_type="text/plain; version=0.0.4; charset=utf-8")

    return store
