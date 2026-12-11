from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET
import zipfile

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, root_mean_squared_error
from xgboost import XGBRegressor

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.data_validation import validate_retail_dataframe  # noqa: E402
from app.features import (  # noqa: E402
    FEATURE_COLUMNS,
    build_daily_panel,
    build_forecast_features,
    generate_walk_forward_splits,
)
from app.models.seasonal_naive import SeasonalNaiveRegressor  # noqa: E402
from app.registry import ModelRegistry  # noqa: E402

RANDOM_SEED = 42


def smape(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    denom = np.abs(y_true) + np.abs(y_pred) + 1e-8
    return float(100.0 * np.mean(2.0 * np.abs(y_true - y_pred) / denom))


def compute_psi_bins(series: np.ndarray, n_bins: int = 10) -> dict[str, list[float]]:
    quantiles = np.linspace(0, 1, n_bins + 1)
    edges = np.quantile(series, quantiles)
    edges[0] = -np.inf
    edges[-1] = np.inf
    edges = np.unique(edges)
    counts, _ = np.histogram(series, bins=edges)
    probs = (counts / max(1, len(series))).tolist()
    return {"edges": [float(e) for e in edges], "probs": [float(p) for p in probs]}


def evaluate_models_walk_forward(feat_df: pd.DataFrame) -> tuple[dict[str, dict[str, float]], dict[str, np.ndarray]]:
    splits = generate_walk_forward_splits(feat_df, n_splits=4, test_days=14, min_train_days=90)
    X_all = feat_df[FEATURE_COLUMNS].to_numpy(dtype=float)
    y_all = feat_df["Quantity"].to_numpy(dtype=float)

    model_factories = {
        "seasonal_naive": lambda: SeasonalNaiveRegressor(lag_col_index=FEATURE_COLUMNS.index("lag_7")),
        "random_forest": lambda: RandomForestRegressor(
            n_estimators=120, max_depth=12, min_samples_leaf=3, random_state=RANDOM_SEED, n_jobs=-1
        ),
        "xgboost": lambda: XGBRegressor(
            n_estimators=180,
            max_depth=6,
            learning_rate=0.05,
            subsample=0.85,
            colsample_bytree=0.85,
            random_state=RANDOM_SEED,
            n_jobs=-1,
        ),
    }

    oof_preds: dict[str, list[np.ndarray]] = {name: [] for name in model_factories}
    oof_targets: list[np.ndarray] = []

    for train_idx, test_idx in splits:
        X_train, y_train = X_all[train_idx], y_all[train_idx]
        X_test, y_test = X_all[test_idx], y_all[test_idx]
        oof_targets.append(y_test)

        for name, factory in model_factories.items():
            model = factory()
            model.fit(X_train, y_train)
            preds = np.maximum(0.0, model.predict(X_test))
            oof_preds[name].append(preds)

    y_concat = np.concatenate(oof_targets)
    metrics: dict[str, dict[str, float]] = {}
    residuals: dict[str, np.ndarray] = {}

    for name in model_factories:
        p_concat = np.concatenate(oof_preds[name])
        metrics[name] = {
            "mae": round(float(mean_absolute_error(y_concat, p_concat)), 4),
            "rmse": round(float(root_mean_squared_error(y_concat, p_concat)), 4),
            "smape": round(smape(y_concat, p_concat), 4),
        }
        residuals[name] = y_concat - p_concat

    return metrics, residuals


def write_model_card(
    card_path: Path,
    version: str,
    selected_algo: str,
    metrics: dict[str, dict[str, float]],
    validation_report: dict,
    row_count: int,
) -> None:
    card_path.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        "# Model Card: Demand Forecast (`demand_forecast`)",
        "",
        f"- **Active Version**: `{version}`",
        f"- **Selected Algorithm**: `{selected_algo}`",
        "- **Task**: Daily SKU demand quantity regression (1 to 60 day autoregressive horizon)",
        f"- **Training Seed**: `{RANDOM_SEED}`",
        "- **Dataset**: UCI Online Retail II (CC BY 4.0) — cleaned & aggregated to top-50 SKUs daily panel",
        f"- **Cleaned Transactions**: `{validation_report['cleaned_rows']}` rows (`{validation_report['unique_skus']}` unique SKUs, {validation_report['min_date']} to {validation_report['max_date']})",
        f"- **Feature Matrix Rows**: `{row_count}` daily SKU observations",
        "- **Validation Method**: Expanding-window Walk-Forward CV (4 folds x 14 days, strictly causal `shift(1)` features)",
        "",
        "## Walk-Forward Validation Metrics (Measured)",
        "",
        "| Model | MAE | RMSE | sMAPE (%) |",
        "|---|---:|---:|---:|",
    ]
    for name, m in metrics.items():
        marker = " **(selected)**" if name == selected_algo else ""
        lines.append(f"| {name}{marker} | {m['mae']} | {m['rmse']} | {m['smape']} |")

    lines.extend(
        [
            "",
            "## Limitations & Ethical Use",
            "- Trained on historical UK retail wholesale transactions (2009–2011); cold-start SKUs without 28 days of history fall back to observed mean padding.",
            "- Predictions include empirical 80% (`q10`/`q90`) intervals scaled by `sqrt(horizon_step)`.",
            "- Zero generative AI; deterministic tabular features and tree ensembles only.",
        ]
    )
    card_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _col_index(cell_ref: str) -> int:
    idx = 0
    for ch in cell_ref:
        if ch.isalpha():
            idx = idx * 26 + (ord(ch.upper()) - ord("A") + 1)
        else:
            break
    return max(0, idx - 1)


def _excel_serial_to_iso(serial_str: str) -> str:
    try:
        days = float(serial_str)
        dt = datetime(1899, 12, 30) + timedelta(days=days)
        return dt.strftime("%Y-%m-%d %H:%M:%S")
    except Exception:
        return serial_str


def load_excel_fast(xlsx_path: Path) -> pd.DataFrame:
    cache_csv = xlsx_path.with_suffix(".cached.csv")
    if cache_csv.exists():
        print(f"Loading cached CSV {cache_csv}...", flush=True)
        return pd.read_csv(cache_csv)

    print(f"Fast-streaming XLSX XML {xlsx_path}...", flush=True)
    with zipfile.ZipFile(xlsx_path, "r") as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            with zf.open("xl/sharedStrings.xml") as ssf:
                for event, elem in ET.iterparse(ssf, events=("end",)):
                    if elem.tag.endswith("}si"):
                        parts = [t.text or "" for t in elem.iter() if t.tag.endswith("}t")]
                        shared_strings.append("".join(parts))
                        elem.clear()
        print(f"Loaded {len(shared_strings)} shared strings", flush=True)

        sheet_files = sorted(
            name for name in zf.namelist() if name.startswith("xl/worksheets/sheet") and name.endswith(".xml")
        )
        frames = []
        for sheet_file in sheet_files:
            rows: list[list[str | None]] = []
            headers: list[str] | None = None
            date_col_idx: int | None = None
            with zf.open(sheet_file) as sf:
                for event, elem in ET.iterparse(sf, events=("end",)):
                    if elem.tag.endswith("}row"):
                        row_vals: list[str | None] = [None] * (len(headers) if headers else 8)
                        for cell in elem:
                            ref = cell.attrib.get("r", "A1")
                            cidx = _col_index(ref)
                            if cidx >= len(row_vals):
                                row_vals.extend([None] * (cidx - len(row_vals) + 1))
                            ctype = cell.attrib.get("t")
                            val_elem = None
                            for child in cell:
                                if child.tag.endswith("}v"):
                                    val_elem = child
                                    break
                            raw_val = val_elem.text if val_elem is not None else None
                            if raw_val is not None and ctype == "s":
                                raw_val = shared_strings[int(raw_val)]
                            elif raw_val is not None and date_col_idx is not None and cidx == date_col_idx:
                                raw_val = _excel_serial_to_iso(raw_val)
                            row_vals[cidx] = raw_val
                        if headers is None:
                            headers = [str(v).strip() if v else f"col_{i}" for i, v in enumerate(row_vals)]
                            if "InvoiceDate" in headers:
                                date_col_idx = headers.index("InvoiceDate")
                        else:
                            rows.append(row_vals[: len(headers)])
                        elem.clear()
            if headers and rows:
                frames.append(pd.DataFrame(rows, columns=headers))
                print(f"Parsed {sheet_file}: {len(rows)} rows", flush=True)

    full_df = pd.concat(frames, ignore_index=True)
    full_df.to_csv(cache_csv, index=False)
    print(f"Cached CSV at {cache_csv}", flush=True)
    return full_df


def train_and_register(
    xlsx_path: Path,
    registry_dir: Path,
    card_path: Path,
    promote: bool = True,
) -> dict:
    raw_df = load_excel_fast(xlsx_path)

    cleaned_df, validation_report = validate_retail_dataframe(raw_df)
    print(f"Validated {validation_report['cleaned_rows']} rows", flush=True)
    panel_df = build_daily_panel(cleaned_df, top_n_skus=50)
    feat_df = build_forecast_features(panel_df)
    print(f"Built feature matrix: {feat_df.shape}", flush=True)

    metrics, residuals = evaluate_models_walk_forward(feat_df)
    print("Walk-forward validation metrics:")
    print(json.dumps(metrics, indent=2))

    baseline_rmse = metrics["seasonal_naive"]["rmse"]
    candidates = {k: v for k, v in metrics.items() if k != "seasonal_naive"}
    best_algo = min(candidates.keys(), key=lambda k: candidates[k]["rmse"])
    if metrics[best_algo]["rmse"] >= baseline_rmse:
        raise RuntimeError(
            f"Best ML model {best_algo} (RMSE={metrics[best_algo]['rmse']}) did not beat seasonal_naive baseline (RMSE={baseline_rmse})"
        )

    X_full = feat_df[FEATURE_COLUMNS].to_numpy(dtype=float)
    y_full = feat_df["Quantity"].to_numpy(dtype=float)

    if best_algo == "xgboost":
        estimator = XGBRegressor(
            n_estimators=180,
            max_depth=6,
            learning_rate=0.05,
            subsample=0.85,
            colsample_bytree=0.85,
            random_state=RANDOM_SEED,
            n_jobs=-1,
        )
    else:
        estimator = RandomForestRegressor(
            n_estimators=120, max_depth=12, min_samples_leaf=3, random_state=RANDOM_SEED, n_jobs=-1
        )

    estimator.fit(X_full, y_full)

    best_residuals = residuals[best_algo]
    baseline_psi = {
        col: compute_psi_bins(feat_df[col].to_numpy(dtype=float))
        for col in FEATURE_COLUMNS
    }

    artifact = {
        "estimator": estimator,
        "feature_columns": FEATURE_COLUMNS,
        "feature_means": {col: float(feat_df[col].mean()) for col in FEATURE_COLUMNS},
        "residual_std": float(np.std(best_residuals)),
        "residual_q10": float(np.quantile(best_residuals, 0.10)),
        "residual_q90": float(np.quantile(best_residuals, 0.90)),
        "default_sku_mean": float(y_full.mean()),
    }

    version = datetime.now(timezone.utc).strftime("v%Y%m%d%H%M%S")
    registry = ModelRegistry(registry_dir)
    meta = registry.save_version(
        model_name="demand_forecast",
        version=version,
        artifact=artifact,
        metadata={
            "algorithm": best_algo,
            "seed": RANDOM_SEED,
            "dataset": "UCI Online Retail II (CC BY 4.0)",
            "validation_report": validation_report,
            "metrics": metrics,
            "selected_metrics": metrics[best_algo],
            "baseline_psi": baseline_psi,
        },
    )

    if promote:
        ptr = registry.get_pointer("demand_forecast")
        registry.promote_cas("demand_forecast", version, expected_cas_seq=ptr.get("cas_seq", 0))
        write_model_card(card_path, version, best_algo, metrics, validation_report, len(feat_df))

    return {"version": version, "algorithm": best_algo, "metrics": metrics, "sha256": meta["sha256"]}


if __name__ == "__main__":
    raw_xlsx = ML_ROOT / "data" / "raw" / "online_retail_II.xlsx"
    reg_dir = ML_ROOT / "registry"
    model_card_path = ML_ROOT / "docs" / "model_cards" / "demand_forecast.md"
    result = train_and_register(raw_xlsx, reg_dir, model_card_path, promote=True)
    print("Registered and promoted demand_forecast:", json.dumps(result, indent=2))

