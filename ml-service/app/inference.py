"""Model registry bundle loader and pure typed ML inference services."""

from pathlib import Path
from typing import Any

from app.classifiers import run_delivery_delay as run_delivery_delay
from app.classifiers import run_inventory_anomaly as run_inventory_anomaly
from app.demand_forecast import run_demand_forecast as run_demand_forecast
from app.exceptions import ModelUnavailableError
from app.model_runtime import LoadedModel
from app.registry import ModelRegistry
from app.shared_catalog import load_shared_json

MODEL_NAMES: tuple[str, ...] = tuple(str(name) for name in load_shared_json("mlModelNames.json"))


class ModelRegistryBundle:
    """Single registry loader managing verified active ML models for an app lifecycle."""

    def __init__(self, registry_dir: Path) -> None:
        self.registry = ModelRegistry(registry_dir)
        self._models: dict[str, LoadedModel] = {}

    def load_all(self) -> None:
        """Verify SHA-256 checksums and load every required active model into memory."""
        loaded: dict[str, LoadedModel] = {}
        for model_name in MODEL_NAMES:
            artifact, metadata = self.registry.load_active(model_name)
            estimator = artifact.get("estimator")
            if estimator is not None and hasattr(estimator, "n_jobs"):
                # Avoid OpenMP/joblib worker thrashing under concurrent API requests.
                estimator.n_jobs = 1
            loaded[model_name] = LoadedModel(artifact=artifact, metadata=metadata)
        self._models = loaded

    def clear(self) -> None:
        """Clear loaded model references on service shutdown."""
        self._models = {}

    def get(self, model_name: str) -> LoadedModel:
        """Return loaded model entry or raise ModelUnavailableError."""
        entry = self._models.get(model_name)
        if entry is None:
            raise ModelUnavailableError.for_model(model_name)
        return entry

    def active_versions(self) -> dict[str, str]:
        """Return mapping from loaded model name to active version string."""
        return {name: str(entry.metadata["version"]) for name, entry in self._models.items()}

    def snapshot_metadata(self) -> dict[str, dict[str, Any]]:
        """Return model metadata dicts for Prometheus exposition."""
        return {name: entry.metadata for name, entry in self._models.items()}
