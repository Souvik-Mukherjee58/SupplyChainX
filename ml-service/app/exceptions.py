"""Domain and infrastructure exception hierarchy for the SupplyChainX ML service."""

from pathlib import Path
from typing import Any

from app.error_catalog import KNOWN_ERROR_CODES as KNOWN_ERROR_CODES
from app.error_catalog import UnknownErrorCodeError as UnknownErrorCodeError
from app.error_catalog import assert_known_code


class MlServiceError(RuntimeError):
    """Base error mapped to the shared JSON error envelope."""

    code: str = "ML_INTERNAL_ERROR"
    status_code: int = 500

    def __init_subclass__(cls, **kwargs: Any) -> None:
        """Reject subclasses whose class-level code is missing from the shared catalog."""
        super().__init_subclass__(**kwargs)
        assert_known_code(cls.code)

    def __init__(
        self,
        message: str,
        *,
        code: str | None = None,
        status_code: int | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        if code is not None:
            self.code = code
        if status_code is not None:
            self.status_code = status_code
        self.details: dict[str, Any] = details or {}


class RegistryIntegrityError(MlServiceError):
    """Raised when a model artifact or pointer is missing, corrupted, or tampered."""

    code = "ML_REGISTRY_INTEGRITY"
    status_code = 500

    @classmethod
    def corrupt_pointer(cls, model_name: str) -> "RegistryIntegrityError":
        """Construct an error for an unreadable or malformed active pointer file."""
        return cls(
            f"Corrupt active pointer for {model_name}",
            details={"model": model_name},
        )

    @classmethod
    def unknown_policy_method(cls, method: str) -> "RegistryIntegrityError":
        """Construct an error for a forecast policy naming a method this service does not have."""
        return cls(
            f"Forecast policy names unknown method {method}",
            details={"model": "demand_forecast", "method": method},
        )

    @classmethod
    def missing_version(cls, model_name: str, version: str) -> "RegistryIntegrityError":
        """Construct an error when a referenced model version directory does not exist."""
        return cls(
            f"Missing metadata or artifact for {model_name}:{version}",
            details={"model": model_name, "version": version},
        )

    @classmethod
    def corrupt_metadata(cls, model_name: str, version: str) -> "RegistryIntegrityError":
        """Construct an error when version metadata JSON cannot be decoded."""
        return cls(
            f"Corrupt metadata JSON for {model_name}:{version}",
            details={"model": model_name, "version": version},
        )

    @classmethod
    def missing_artifact(cls, artifact_path: Path) -> "RegistryIntegrityError":
        """Construct an error when an artifact binary is absent."""
        return cls(
            f"Missing model artifact: {artifact_path}",
            details={"path": str(artifact_path)},
        )

    @classmethod
    def missing_metadata(cls, meta_path: Path) -> "RegistryIntegrityError":
        """Construct an error when a version metadata JSON file is absent."""
        return cls(
            f"Missing model metadata: {meta_path}",
            details={"path": str(meta_path)},
        )

    @classmethod
    def missing_sha256(cls, model_name: str, version: str) -> "RegistryIntegrityError":
        """Construct an error when metadata lacks the SHA-256 checksum."""
        return cls(
            f"Missing sha256 in metadata for {model_name}:{version}",
            details={"model": model_name, "version": version},
        )

    @classmethod
    def sha256_mismatch(
        cls,
        model_name: str,
        version: str,
        expected: str,
        actual: str,
    ) -> "RegistryIntegrityError":
        """Construct an error when artifact bytes fail SHA-256 verification."""
        return cls(
            f"SHA-256 mismatch for {model_name}:{version} (expected {expected}, got {actual})",
            details={"model": model_name, "version": version},
        )

    @classmethod
    def no_previous_version(cls, model_name: str) -> "RegistryIntegrityError":
        """Construct an error when rollback has no previous active version."""
        return cls(
            f"No previous version available to rollback for {model_name}",
            details={"model": model_name},
        )

    @classmethod
    def no_active_version(cls, model_name: str) -> "RegistryIntegrityError":
        """Construct an error when active pointer has no active version."""
        return cls(
            f"No active model version configured for {model_name}",
            details={"model": model_name},
        )


class RegistryCasError(MlServiceError):
    """Raised when compare-and-swap fails due to concurrent active pointer update."""

    code = "ML_REGISTRY_CAS_CONFLICT"
    status_code = 409

    @classmethod
    def sequence_mismatch(
        cls,
        model_name: str,
        expected_cas_seq: int,
        found_cas_seq: object,
    ) -> "RegistryCasError":
        """Construct a CAS sequence mismatch error."""
        return cls(
            f"CAS conflict for {model_name}: expected seq {expected_cas_seq}, "
            f"found {found_cas_seq}",
            details={
                "model": model_name,
                "expectedCasSeq": expected_cas_seq,
                "foundCasSeq": found_cas_seq,
            },
        )


class AuthenticationError(MlServiceError):
    """Raised when internal service authentication fails."""

    code = "UNAUTHORIZED"
    status_code = 401

    @classmethod
    def invalid_internal_token(cls) -> "AuthenticationError":
        """Construct an unauthorized internal token error."""
        return cls("Invalid internal token")


class AccessForbiddenError(MlServiceError):
    """Raised when a non-internal caller attempts to scrape metrics."""

    code = "FORBIDDEN"
    status_code = 403

    @classmethod
    def internal_only(cls) -> "AccessForbiddenError":
        """Construct an internal-only access denied error."""
        return cls("Internal only")


class ModelUnavailableError(MlServiceError):
    """Raised when a model is not loaded in the ML service bundle."""

    code = "ML_MODEL_UNAVAILABLE"
    status_code = 503

    @classmethod
    def for_model(cls, model_name: str) -> "ModelUnavailableError":
        """Construct a model-unavailable error."""
        return cls(f"Model {model_name} not loaded", details={"model": model_name})


class DetectorNotFittedError(MlServiceError):
    """Raised when scoring is attempted before fitting an anomaly detector."""

    code = "ML_DETECTOR_UNFITTED"
    status_code = 500

    @classmethod
    def unfitted(cls) -> "DetectorNotFittedError":
        """Construct an unfitted detector error."""
        return cls("Detector must be fitted before scoring")


class DataValidationError(ValueError):
    """Raised when retail input data violates required schema constraints."""

    @classmethod
    def missing_columns(cls, columns: list[str]) -> "DataValidationError":
        """Construct a missing-columns validation error."""
        return cls(f"Missing required columns: {columns}")


class EmptySkuHistoryError(ValueError):
    """Raised when no SKU history exists prior to the selection cutoff week."""

    def __init__(self) -> None:
        super().__init__("No SKU history available before selection_cutoff_week")


class UnknownForecastStatusError(ValueError):
    """Raised when a forecast response carries a status outside shared/forecastStatuses.json."""

    def __init__(self, status: str) -> None:
        super().__init__(f"Unknown forecast status: {status}")


class EmptyForecastHistoryError(ValueError):
    """Raised when a weekly series is requested for a SKU with no history at all."""

    def __init__(self) -> None:
        super().__init__("A weekly series needs at least one history point")


class InsufficientSkuHistoryError(ValueError):
    """Raised when zero SKUs meet minimum weekly history thresholds."""

    def __init__(self) -> None:
        super().__init__("No SKUs meet the minimum weekly history requirements")


class InsufficientWalkForwardDataError(ValueError):
    """Raised when available history cannot support requested walk-forward folds."""

    @classmethod
    def for_weeks(
        cls,
        total_weeks: int,
        n_splits: int,
        test_weeks: int,
    ) -> "InsufficientWalkForwardDataError":
        """Construct an error describing the minimum required week count."""
        return cls(
            f"Not enough unique weeks ({total_weeks}) for {n_splits} "
            f"walk-forward folds of {test_weeks}w"
        )
