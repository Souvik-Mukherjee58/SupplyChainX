"""FastAPI application factory, exception mapping, and versioned inference routers."""

import hmac
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import APIRouter, Depends, FastAPI, Header, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config import Settings, get_settings
from app.exceptions import AuthenticationError, MlServiceError
from app.inference import (
    ModelRegistryBundle,
    run_delivery_delay,
    run_demand_forecast,
    run_inventory_anomaly,
)
from app.observability import MlMetricsStore, install_observability
from app.schemas import (
    AnomalyRequest,
    AnomalyResponse,
    ApiErrorDetail,
    ApiErrorResponse,
    DeliveryDelayRequest,
    DeliveryDelayResponse,
    ForecastRequest,
    ForecastResponse,
    HealthResponse,
)


def _error_envelope_response(
    *,
    status_code: int,
    code: str,
    message: str,
    details: dict[str, object] | list[object] | None = None,
) -> JSONResponse:
    envelope = ApiErrorResponse(
        error=ApiErrorDetail(
            code=code,
            message=message,
            details=details if details is not None else {},
        )
    )
    return JSONResponse(status_code=status_code, content=envelope.model_dump(by_alias=True))


def _register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(MlServiceError)
    async def handle_ml_service_error(
        _request: Request,
        exc: MlServiceError,
    ) -> JSONResponse:
        return _error_envelope_response(
            status_code=exc.status_code,
            code=exc.code,
            message=exc.message,
            details=exc.details,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request,
        exc: RequestValidationError,
    ) -> JSONResponse:
        return _error_envelope_response(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            code="VALIDATION_ERROR",
            message="Request validation failed",
            details=list(exc.errors()),
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(
        _request: Request,
        exc: StarletteHTTPException,
    ) -> JSONResponse:
        return _error_envelope_response(
            status_code=exc.status_code,
            code=f"HTTP_{exc.status_code}",
            message=str(exc.detail),
        )


def _build_inference_routers(
    bundle: ModelRegistryBundle,
    metrics_store: MlMetricsStore,
    settings: Settings,
) -> tuple[APIRouter, APIRouter]:
    def verify_internal_token(x_internal_token: str | None = Header(default=None)) -> None:
        # F25: with no token configured, nothing matches (fail closed).
        configured = settings.ml_internal_token
        if (
            not configured
            or not x_internal_token
            # G14: compared as UTF-8 bytes; str comparison raises on non-ASCII input (a 500).
            or not hmac.compare_digest(x_internal_token.encode(), configured.encode())
        ):
            raise AuthenticationError.invalid_internal_token()

    root_router = APIRouter()
    v1_router = APIRouter(prefix="/v1")

    def health() -> HealthResponse:
        return HealthResponse(status="ok", active_models=bundle.active_versions())

    def forecast(req: ForecastRequest) -> ForecastResponse:
        t0 = time.perf_counter()
        loaded = bundle.get("demand_forecast")
        response = run_demand_forecast(loaded, req)
        metrics_store.observe_prediction(
            "demand_forecast",
            response.model_version,
            "ok",
            time.perf_counter() - t0,
        )
        return response

    def predict_delivery_delay(req: DeliveryDelayRequest) -> DeliveryDelayResponse:
        t0 = time.perf_counter()
        loaded = bundle.get("delivery_delay")
        response = run_delivery_delay(loaded, req)
        metrics_store.observe_prediction(
            "delivery_delay",
            response.model_version,
            "ok",
            time.perf_counter() - t0,
        )
        return response

    def predict_inventory_anomaly(req: AnomalyRequest) -> AnomalyResponse:
        t0 = time.perf_counter()
        loaded = bundle.get("inventory_anomaly")
        response = run_inventory_anomaly(loaded, req)
        metrics_store.observe_prediction(
            "inventory_anomaly",
            response.model_version,
            "ok",
            time.perf_counter() - t0,
        )
        return response

    for router in (root_router, v1_router):
        router.add_api_route("/health", health, methods=["GET"], response_model=HealthResponse)
        router.add_api_route(
            "/forecast",
            forecast,
            methods=["POST"],
            response_model=ForecastResponse,
            dependencies=[Depends(verify_internal_token)],
        )
        router.add_api_route(
            "/predict/delivery-delay",
            predict_delivery_delay,
            methods=["POST"],
            response_model=DeliveryDelayResponse,
            dependencies=[Depends(verify_internal_token)],
        )
        router.add_api_route(
            "/predict/inventory-anomaly",
            predict_inventory_anomaly,
            methods=["POST"],
            response_model=AnomalyResponse,
            dependencies=[Depends(verify_internal_token)],
        )

    return root_router, v1_router


def create_app(custom_settings: Settings | None = None) -> FastAPI:
    """Create a stateless FastAPI ML inference application with lifespan model verification."""
    settings = custom_settings or get_settings()
    bundle = ModelRegistryBundle(Path(settings.ml_registry_dir))

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        bundle.load_all()
        application.state.bundle = bundle
        yield
        bundle.clear()

    app = FastAPI(title="SupplyChainX ML Service", version="1.2.0", lifespan=lifespan)
    metrics_store = install_observability(app, bundle, settings)
    _register_exception_handlers(app)

    root_router, v1_router = _build_inference_routers(bundle, metrics_store, settings)
    app.include_router(root_router)
    app.include_router(v1_router)
    return app


app = create_app()
