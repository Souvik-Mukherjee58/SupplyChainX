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

from app.data_validation import BULK_ORDER_CAP, validate_retail_dataframe  # noqa: E402
from app.features import (  # noqa: E402
    FEATURE_COLUMNS,
    MIN_ACTIVE_WEEKS,
    MIN_MEAN_WEEKLY_QTY,
    MIN_SPAN_WEEKS,
    build_forecast_features,
    build_weekly_panel,
    generate_walk_forward_splits,
)
from app.models.seasonal_naive import SeasonalNaiveRegressor  # noqa: E402
from app.registry import ModelRegistry  # noqa: E402

RANDOM_SEED = 42
PRIMARY_METRIC = "wape"
MIN_WAPE_IMPROVEMENT = 0.05
MIN_FOLDS_WON = 3


def compute_wape(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    denom = float(np.sum(np.abs(y_true)))
    if denom <= 1e-8:
        return 0.0
    return float(np.sum(np.abs(y_true - y_pred)) / denom)


def compute_smape(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    denom = np.abs(y_true) + np.abs(y_pred) + 1e-8
    return float(100.0 * np.mean(2.0 * np.abs(y_true - y_pred) / denom))


def compute_prediction_bounds(
    y_pred: np.ndarray,
    q10: float,
    q90: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Compute prediction intervals with lower bounds strictly clipped at 0."""
    lower = np.maximum(0.0, y_pred + q10)
    upper = np.maximum(y_pred, y_pred + q90)
    return lower, upper


def evaluate_out_of_sample_coverage(
    y_test: np.ndarray,
    y_pred: np.ndarray,
    prior_residuals: np.ndarray,
) -> dict[str, float] | None:
    """Compute q10/q90 strictly from prior_residuals (folds < k) and evaluate coverage on y_test."""
    if len(prior_residuals) == 0:
        return None
    q10 = float(np.quantile(prior_residuals, 0.10))
    q90 = float(np.quantile(prior_residuals, 0.90))
    lower, upper = compute_prediction_bounds(y_pred, q10, q90)
    coverage = float(np.mean((y_test >= lower) & (y_test <= upper)))
    return {
        "q10": round(q10, 4),
        "q90": round(q90, 4),
        "coverage_80": round(coverage, 4),
    }


def compute_psi_bins(series: np.ndarray, n_bins: int = 10) -> dict[str, list[float]]:
    quantiles = np.linspace(0, 1, n_bins + 1)
    edges = np.quantile(series, quantiles)
    edges[0] = -np.inf
    edges[-1] = np.inf
    edges = np.unique(edges)
    counts, _ = np.histogram(series, bins=edges)
    probs = (counts / max(1, len(series))).tolist()
    return {"edges": [float(e) for e in edges], "probs": [float(p) for p in probs]}


def evaluate_promotion_decision(
    fold_metrics: list[dict[str, dict[str, float]]],
    mean_metrics: dict[str, dict[str, float]],
    baseline_key: str = "seasonal_naive",
    min_wape_improvement: float = MIN_WAPE_IMPROVEMENT,
    min_folds_won: int = MIN_FOLDS_WON,
) -> dict:
    """Promote an ML model only if it beats seasonal_naive by >= 5% on mean WAPE AND wins >= 3 of 4 folds."""
    baseline_wape = float(mean_metrics[baseline_key]["wape"])
    eligible = []

    for model_name, metrics in mean_metrics.items():
        if model_name == baseline_key:
            continue
        cand_wape = float(metrics["wape"])
        rel_improvement = (
            (baseline_wape - cand_wape) / baseline_wape if baseline_wape > 1e-8 else 0.0
        )
        folds_won = sum(
            1 for fold in fold_metrics if fold[model_name]["wape"] < fold[baseline_key]["wape"]
        )
        if rel_improvement >= min_wape_improvement and folds_won >= min_folds_won:
            eligible.append(
                {
                    "algorithm": model_name,
                    "wape": cand_wape,
                    "rel_improvement": round(rel_improvement, 4),
                    "folds_won": folds_won,
                }
            )

    if eligible:
        winner = min(eligible, key=lambda c: c["wape"])
        return {
            "selected_algorithm": winner["algorithm"],
            "is_baseline": False,
            "reason": (
                f"{winner['algorithm']} beat {baseline_key} by {winner['rel_improvement'] * 100:.2f}% WAPE "
                f"and won {winner['folds_won']}/{len(fold_metrics)} folds"
            ),
            "folds_won": winner["folds_won"],
            "relative_wape_improvement": winner["rel_improvement"],
        }

    return {
        "selected_algorithm": baseline_key,
        "is_baseline": True,
        "reason": (
            f"No candidate achieved >= {min_wape_improvement * 100:.0f}% WAPE improvement "
            f"and >= {min_folds_won}/{len(fold_metrics)} folds won; serving {baseline_key} baseline"
        ),
        "folds_won": 0,
        "relative_wape_improvement": 0.0,
    }


def _build_model_factories() -> dict:
    return {
        "seasonal_naive": {
            "use_log_target": False,
            "factory": lambda: SeasonalNaiveRegressor(lag_col_index=FEATURE_COLUMNS.index("lag_4w")),
        },
        "random_forest": {
            "use_log_target": True,
            "factory": lambda: RandomForestRegressor(
                n_estimators=150, max_depth=10, min_samples_leaf=3, random_state=RANDOM_SEED, n_jobs=-1
            ),
        },
        "xgboost": {
            "use_log_target": True,
            "factory": lambda: XGBRegressor(
                n_estimators=180,
                max_depth=5,
                learning_rate=0.05,
                subsample=0.85,
                colsample_bytree=0.85,
                random_state=RANDOM_SEED,
                n_jobs=-1,
            ),
        },
    }


def evaluate_models_walk_forward(
    feat_df: pd.DataFrame,
    uncapped_feat_df: pd.DataFrame | None = None,
) -> dict:
    splits = generate_walk_forward_splits(feat_df, n_splits=4, test_weeks=4, min_train_weeks=24)
    X_all = feat_df[FEATURE_COLUMNS].to_numpy(dtype=float)
    y_all = feat_df["Quantity"].to_numpy(dtype=float)

    if uncapped_feat_df is not None:
        y_uncapped_all = uncapped_feat_df["Quantity"].to_numpy(dtype=float)
    else:
        y_uncapped_all = y_all

    factories = _build_model_factories()
    fold_metrics: list[dict[str, dict[str, float | None]]] = []
    oof_preds: dict[str, list[np.ndarray]] = {name: [] for name in factories}
    oof_targets: list[np.ndarray] = []
    oof_uncapped_targets: list[np.ndarray] = []
    prior_residuals: dict[str, list[np.ndarray]] = {name: [] for name in factories}
    oos_coverages: dict[str, list[float]] = {name: [] for name in factories}

    for fold_idx, (train_idx, test_idx) in enumerate(splits, start=1):
        X_train, y_train = X_all[train_idx], y_all[train_idx]
        X_test, y_test = X_all[test_idx], y_all[test_idx]
        y_test_uncapped = y_uncapped_all[test_idx]

        oof_targets.append(y_test)
        oof_uncapped_targets.append(y_test_uncapped)

        fold_raw_preds: dict[str, np.ndarray] = {}
        for name, spec in factories.items():
            model = spec["factory"]()
            y_fit = np.log1p(y_train) if spec["use_log_target"] else y_train
            model.fit(X_train, y_fit)
            raw_out = model.predict(X_test)
            preds = np.maximum(0.0, np.expm1(raw_out) if spec["use_log_target"] else raw_out)
            fold_raw_preds[name] = preds
            oof_preds[name].append(preds)

        baseline_mae_fold = max(
            1e-8, float(mean_absolute_error(y_test, fold_raw_preds["seasonal_naive"]))
        )
        fold_entry: dict[str, dict[str, float | None]] = {}
        for name, preds in fold_raw_preds.items():
            # Out-of-sample coverage: evaluate fold k using q10/q90 strictly from folds < k
            prior_res_arr = (
                np.concatenate(prior_residuals[name]) if prior_residuals[name] else np.array([])
            )
            oos_iv = evaluate_out_of_sample_coverage(y_test, preds, prior_res_arr)
            if oos_iv is not None:
                oos_coverages[name].append(oos_iv["coverage_80"])

            # Append fold k residuals AFTER evaluating fold k coverage
            prior_residuals[name].append(y_test - preds)

            mae_val = float(mean_absolute_error(y_test, preds))
            fold_entry[name] = {
                "fold": fold_idx,
                "wape": round(compute_wape(y_test, preds), 4),
                "uncapped_wape": round(compute_wape(y_test_uncapped, preds), 4),
                "mase": round(mae_val / baseline_mae_fold, 4),
                "mae": round(mae_val, 4),
                "rmse": round(float(root_mean_squared_error(y_test, preds)), 4),
                "smape": round(compute_smape(y_test, preds), 4),
                "oos_coverage_80": oos_iv["coverage_80"] if oos_iv is not None else None,
            }
        fold_metrics.append(fold_entry)

    y_concat = np.concatenate(oof_targets)
    y_uncapped_concat = np.concatenate(oof_uncapped_targets)
    baseline_mae_oof = max(
        1e-8, float(mean_absolute_error(y_concat, np.concatenate(oof_preds["seasonal_naive"])))
    )

    mean_metrics: dict[str, dict[str, float]] = {}
    interval_stats: dict[str, dict[str, float]] = {}

    for name in factories:
        p_concat = np.concatenate(oof_preds[name])
        mae_val = float(mean_absolute_error(y_concat, p_concat))
        all_residuals = y_concat - p_concat
        q10_full = round(float(np.quantile(all_residuals, 0.10)), 4)
        q90_full = round(float(np.quantile(all_residuals, 0.90)), 4)
        mean_oos_cov = round(float(np.mean(oos_coverages[name])), 4) if oos_coverages[name] else 0.0

        interval_stats[name] = {
            "q10": q10_full,
            "q90": q90_full,
            "empirical_coverage_80": mean_oos_cov,
        }
        mean_metrics[name] = {
            "wape": round(compute_wape(y_concat, p_concat), 4),
            "uncapped_wape": round(compute_wape(y_uncapped_concat, p_concat), 4),
            "mase": round(mae_val / baseline_mae_oof, 4),
            "mae": round(mae_val, 4),
            "rmse": round(float(root_mean_squared_error(y_concat, p_concat)), 4),
            "smape": round(compute_smape(y_concat, p_concat), 4),
            "empirical_coverage_80": mean_oos_cov,
        }

    return {
        "fold_metrics": fold_metrics,
        "mean_metrics": mean_metrics,
        "interval_stats": interval_stats,
    }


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
                for _event, elem in ET.iterparse(ssf, events=("end",)):
                    if elem.tag.endswith("}si"):
                        parts = [t.text or "" for t in elem.iter() if t.tag.endswith("}t")]
                        shared_strings.append("".join(parts))
                        elem.clear()

        sheet_files = sorted(
            name for name in zf.namelist() if name.startswith("xl/worksheets/sheet") and name.endswith(".xml")
        )
        frames = []
        for sheet_file in sheet_files:
            rows: list[list[str | None]] = []
            headers: list[str] | None = None
            date_col_idx: int | None = None
            with zf.open(sheet_file) as sf:
                for _event, elem in ET.iterparse(sf, events=("end",)):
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

    full_df = pd.concat(frames, ignore_index=True)
    full_df.to_csv(cache_csv, index=False)
    return full_df


def write_model_card(
    card_path: Path,
    version: str,
    decision: dict,
    eval_result: dict,
    validation_report: dict,
    filter_report: dict,
    row_count: int,
) -> None:
    card_path.parent.mkdir(parents=True, exist_ok=True)
    selected = decision["selected_algorithm"]
    mean_metrics = eval_result["mean_metrics"]
    fold_metrics = eval_result["fold_metrics"]
    interval_stats = eval_result["interval_stats"]

    lines = [
        "# Model Card: Weekly Demand Forecast (`demand_forecast`)",
        "",
        f"- **Active Version**: `{version}`",
        f"- **Served Model**: `{selected}` (`is_baseline={decision['is_baseline']}`)",
        f"- **Promotion Decision**: {decision['reason']}",
        f"- **Primary Metric (Pre-declared)**: `WAPE` + `MASE` vs `seasonal_naive` (`>= 5%` WAPE improvement and `>= 3/4` folds won required for ML promotion)",
        f"- **Secondary Metrics**: `uncapped_wape` (evaluated against uncapped actuals), `MAE`, `RMSE` (`sMAPE` reported only)",
        "- **Prediction Interval Calibration**: Out-of-sample `q10`/`q90` computed strictly from prior folds `< k` and evaluated on fold `k` (folds 2–4; fold 1 skipped), lower bounds clipped at `0`.",
        f"- **Granularity & Target Transform**: Weekly SKU demand (`W-MON`), `log1p` target for tree models",
        f"- **Training Seed**: `{RANDOM_SEED}`",
        f"- **Dataset**: UCI Online Retail II (CC BY 4.0) — `{validation_report['cleaned_rows']}` cleaned rows",
        f"- **Outlier & Bulk Order Rule**: Flagged & capped single invoice lines `Quantity > {BULK_ORDER_CAP}` (`{validation_report['bulk_orders_capped']}` lines capped)",
        f"- **Leak-Free SKU Filter Rule**: Selected strictly on weeks `< {filter_report.get('selection_cutoff_week')}` (`>= {MIN_ACTIVE_WEEKS}` active weeks, `>= {MIN_SPAN_WEEKS}` span weeks, mean weekly qty `>= {MIN_MEAN_WEEKLY_QTY}` -> `{filter_report['selected_skus']}` of `{filter_report['eligible_skus']}` eligible / `{filter_report['candidate_skus']}` candidates)",
        f"- **Feature Matrix Rows**: `{row_count}` weekly SKU observations",
        "",
        "## Overall Walk-Forward OOF Metrics & Out-of-Sample 80% Interval Coverage (Measured)",
        "",
        "| Model | WAPE | Uncapped WAPE | MASE | MAE | RMSE | sMAPE (%) | OOS 80% Coverage (Folds 2–4) |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for name, m in mean_metrics.items():
        tag = " **(served)**" if name == selected else ""
        lines.append(
            f"| {name}{tag} | {m['wape']} | {m['uncapped_wape']} | {m['mase']} | {m['mae']} | {m['rmse']} | {m['smape']} | {m['empirical_coverage_80']} |"
        )

    lines.extend(["", "## Per-Fold Walk-Forward Metrics (4 Folds x 4 Weeks)", ""])
    lines.append("| Fold | Model | WAPE | Uncapped WAPE | MASE | MAE | RMSE | sMAPE (%) | OOS Coverage |")
    lines.append("|---:|---|---:|---:|---:|---:|---:|---:|---:|")
    for fold_entry in fold_metrics:
        for name, m in fold_entry.items():
            cov_str = "skipped (fold 1)" if m["oos_coverage_80"] is None else str(m["oos_coverage_80"])
            lines.append(
                f"| {m['fold']} | {name} | {m['wape']} | {m['uncapped_wape']} | {m['mase']} | {m['mae']} | {m['rmse']} | {m['smape']} | {cov_str} |"
            )

    lines.extend(
        [
            "",
            "## Production Artifact Residual Quantiles (OOF Folds 1–4)",
            "",
            "| Model | q10 | q90 |",
            "|---|---:|---:|",
        ]
    )
    for name, iv in interval_stats.items():
        lines.append(f"| {name} | {iv['q10']} | {iv['q90']} |")

    card_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def train_and_register(
    xlsx_path: Path,
    registry_dir: Path,
    card_path: Path,
    promote: bool = True,
) -> dict:
    raw_df = load_excel_fast(xlsx_path)
    cleaned_capped_df, validation_report = validate_retail_dataframe(raw_df, cap_bulk_orders=True)
    cleaned_uncapped_df, _ = validate_retail_dataframe(raw_df, cap_bulk_orders=False)

    # Select SKUs strictly from data BEFORE the 4x4=16 week holdout cutoff (zero future leakage)
    panel_df, filter_report = build_weekly_panel(cleaned_capped_df, top_n_skus=50, holdout_weeks=16)
    selected_skus = sorted(panel_df["StockCode"].unique().tolist())
    uncapped_panel_df, _ = build_weekly_panel(
        cleaned_uncapped_df,
        selected_skus=selected_skus,
    )

    feat_df = build_forecast_features(panel_df)
    uncapped_feat_df = build_forecast_features(uncapped_panel_df)

    eval_result = evaluate_models_walk_forward(feat_df, uncapped_feat_df=uncapped_feat_df)
    decision = evaluate_promotion_decision(
        eval_result["fold_metrics"],
        eval_result["mean_metrics"],
        baseline_key="seasonal_naive",
    )

    print("Pre-declared primary metric: WAPE + MASE (secondary: uncapped_wape, MAE, RMSE; sMAPE reported only)")
    print("Filter report (leak-free SKU selection):", json.dumps(filter_report, indent=2))
    print("Per-fold walk-forward metrics:")
    print(json.dumps(eval_result["fold_metrics"], indent=2))
    print("Mean walk-forward metrics & out-of-sample 80% interval coverage (folds 2-4):")
    print(json.dumps(eval_result["mean_metrics"], indent=2))
    print("Promotion decision:", json.dumps(decision, indent=2))

    selected_algo = decision["selected_algorithm"]
    factories = _build_model_factories()
    spec = factories[selected_algo]
    use_log = spec["use_log_target"]

    X_full = feat_df[FEATURE_COLUMNS].to_numpy(dtype=float)
    y_full = feat_df["Quantity"].to_numpy(dtype=float)
    y_fit = np.log1p(y_full) if use_log else y_full

    estimator = spec["factory"]()
    estimator.fit(X_full, y_fit)

    iv = eval_result["interval_stats"][selected_algo]
    baseline_psi = {
        col: compute_psi_bins(feat_df[col].to_numpy(dtype=float))
        for col in FEATURE_COLUMNS
    }

    artifact = {
        "estimator": estimator,
        "feature_columns": FEATURE_COLUMNS,
        "feature_means": {col: float(feat_df[col].mean()) for col in FEATURE_COLUMNS},
        "use_log_target": use_log,
        "residual_q10": iv["q10"],
        "residual_q90": iv["q90"],
        "empirical_coverage_80": iv["empirical_coverage_80"],
        "default_sku_mean": float(y_full.mean()),
    }

    version = datetime.now(timezone.utc).strftime("v%Y%m%d%H%M%S")
    registry = ModelRegistry(registry_dir)
    meta = registry.save_version(
        model_name="demand_forecast",
        version=version,
        artifact=artifact,
        metadata={
            "algorithm": selected_algo,
            "is_baseline": decision["is_baseline"],
            "promotion_decision": decision,
            "primary_metric": PRIMARY_METRIC,
            "seed": RANDOM_SEED,
            "granularity": "weekly",
            "dataset": "UCI Online Retail II (CC BY 4.0)",
            "validation_report": validation_report,
            "filter_report": filter_report,
            "fold_metrics": eval_result["fold_metrics"],
            "metrics": eval_result["mean_metrics"],
            "interval_stats": eval_result["interval_stats"],
            "selected_metrics": eval_result["mean_metrics"][selected_algo],
            "baseline_psi": baseline_psi,
        },
    )

    if promote:
        ptr = registry.get_pointer("demand_forecast")
        registry.promote_cas("demand_forecast", version, expected_cas_seq=ptr.get("cas_seq", 0))
        write_model_card(
            card_path,
            version,
            decision,
            eval_result,
            validation_report,
            filter_report,
            len(feat_df),
        )

    return {
        "version": version,
        "algorithm": selected_algo,
        "is_baseline": decision["is_baseline"],
        "decision": decision,
        "mean_metrics": eval_result["mean_metrics"],
        "interval_stats": eval_result["interval_stats"],
        "sha256": meta["sha256"],
    }


if __name__ == "__main__":
    raw_xlsx = ML_ROOT / "data" / "raw" / "online_retail_II.xlsx"
    reg_dir = ML_ROOT / "registry"
    model_card_path = ML_ROOT / "docs" / "model_cards" / "demand_forecast.md"
    result = train_and_register(raw_xlsx, reg_dir, model_card_path, promote=True)
    print("Registered and promoted demand_forecast:", json.dumps(result, indent=2))
