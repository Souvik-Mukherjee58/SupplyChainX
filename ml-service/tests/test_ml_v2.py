from pathlib import Path
import numpy as np
import pandas as pd

from app.features_v2 import ANOMALY_FEATURE_COLUMNS, DELAY_FEATURE_COLUMNS
from app.models.robust_zscore import RobustZScoreAnomalyDetector
from app.registry import ModelRegistry
from scripts.check_drift import check_feature_drift
from scripts.generate_synthetic_datasets import (
    DATASET_LABEL,
    generate_synthetic_shipments,
    generate_synthetic_stock_movements,
)
from scripts.retrain_and_compare import (
    retrain_and_compare_anomaly,
    retrain_and_compare_delivery_delay,
)
from scripts.train_anomaly import chronological_anomaly_split, decide_anomaly_promotion, train_anomaly
from scripts.train_delivery_delay import (
    chronological_3way_split,
    chronological_split,
    decide_delivery_delay_promotion,
    select_cost_optimal_threshold,
    train_delivery_delay,
)
from scripts.train_forecast import compute_psi_bins


def test_synthetic_generators_are_deterministic_and_labelled():
    s1 = generate_synthetic_shipments(n=300, seed=42)
    s2 = generate_synthetic_shipments(n=300, seed=42)
    assert s1.equals(s2)
    assert set(s1["data_label"].unique()) == {DATASET_LABEL}

    a1 = generate_synthetic_stock_movements(n=300, anomaly_rate=0.05, seed=42)
    a2 = generate_synthetic_stock_movements(n=300, anomaly_rate=0.05, seed=42)
    assert a1.equals(a2)
    assert set(a1["data_label"].unique()) == {DATASET_LABEL}
    assert int(a1["is_anomaly"].sum()) >= 10
    # Verify non-anomalous seasonal spikes exist and problem is non-trivially separable
    assert int(((a1["is_anomaly"] == 0) & (a1["qty_to_avg_ratio"] >= 1.7)).sum()) >= 3


def test_delivery_delay_time_split_has_no_leakage():
    df = generate_synthetic_shipments(n=600, seed=42)
    train_df, test_df = chronological_split(df, train_frac=0.7)
    assert train_df["dispatch_date"].max() < test_df["dispatch_date"].min()
    assert len(train_df) + len(test_df) == len(df)


def test_anomaly_time_split_keeps_validation_and_test_separate():
    df = generate_synthetic_stock_movements(n=600, anomaly_rate=0.06, seed=42)
    train_df, val_df, test_df = chronological_anomaly_split(df, train_frac=0.5, val_frac=0.2)
    assert train_df["movement_date"].max() <= val_df["movement_date"].min()
    assert val_df["movement_date"].max() <= test_df["movement_date"].min()
    assert int(val_df["is_anomaly"].sum()) > 0
    assert int(test_df["is_anomaly"].sum()) > 0


def test_promotion_gates_for_delay_and_anomaly():
    delay_win = decide_delivery_delay_promotion(
        {
            "logistic_regression": {"roc_auc": 0.74, "brier_score": 0.21},
            "xgboost_calibrated": {"roc_auc": 0.79, "brier_score": 0.19},
        }
    )
    assert delay_win["selected_algorithm"] == "xgboost_calibrated"
    assert delay_win["is_baseline"] is False

    delay_lose = decide_delivery_delay_promotion(
        {
            "logistic_regression": {"roc_auc": 0.78, "brier_score": 0.18},
            "xgboost_calibrated": {"roc_auc": 0.785, "brier_score": 0.20},
        }
    )
    assert delay_lose["selected_algorithm"] == "logistic_regression"
    assert delay_lose["is_baseline"] is True

    anom_base = decide_anomaly_promotion(
        {
            "robust_zscore": {"precision": 0.95, "f1": 0.92, "pr_auc": 0.96},
            "isolation_forest": {"precision": 0.88, "f1": 0.89, "pr_auc": 0.91},
        }
    )
    assert anom_base["selected_algorithm"] == "robust_zscore"
    assert anom_base["is_baseline"] is True


def test_train_and_register_delivery_delay_and_anomaly_end_to_end(tmp_path: Path):
    reg_dir = tmp_path / "registry"
    delay_res = train_delivery_delay(
        reg_dir,
        tmp_path / "delay_card.md",
        df=generate_synthetic_shipments(n=800, seed=42),
        promote=True,
    )
    assert 0.0 <= delay_res["metrics"][delay_res["algorithm"]]["roc_auc"] <= 1.0
    assert 0.0 <= delay_res["metrics"][delay_res["algorithm"]]["brier_score"] <= 1.0
    assert (tmp_path / "delay_card.md").exists()

    anom_res = train_anomaly(
        reg_dir,
        tmp_path / "anom_card.md",
        df=generate_synthetic_stock_movements(n=1000, anomaly_rate=0.06, seed=42),
        promote=True,
    )
    assert 0.0 < anom_res["metrics"][anom_res["algorithm"]]["precision"] < 1.0
    assert 0.0 < anom_res["metrics"][anom_res["algorithm"]]["pr_auc"] < 1.0
    assert (tmp_path / "anom_card.md").exists()

    registry = ModelRegistry(reg_dir)
    _, d_meta = registry.load_active("delivery_delay")
    assert d_meta["is_synthetic"] is True
    assert set(d_meta["baseline_psi"].keys()) == set(DELAY_FEATURE_COLUMNS)

    _, a_meta = registry.load_active("inventory_anomaly")
    assert a_meta["is_synthetic"] is True
    assert set(a_meta["baseline_psi"].keys()) == set(ANOMALY_FEATURE_COLUMNS)


def test_retrain_and_compare_v2_never_promotes_worse_candidate(tmp_path: Path):
    reg_dir = tmp_path / "registry"
    df_delay = generate_synthetic_shipments(n=600, seed=42)
    train_delivery_delay(reg_dir, tmp_path / "delay.md", df=df_delay, promote=True)

    registry = ModelRegistry(reg_dir)
    # Manually artificially boost active version score in metadata so candidate appears worse
    ptr = registry.get_pointer("delivery_delay")
    meta_path = reg_dir / "delivery_delay" / "versions" / ptr["active_version"] / "metadata.json"
    meta = registry.verify_version("delivery_delay", ptr["active_version"])
    meta["selected_metrics"]["roc_auc"] = 0.9999
    import json

    meta_path.write_text(json.dumps(meta), encoding="utf-8")

    delay_reject = retrain_and_compare_delivery_delay(reg_dir, tmp_path / "delay.md", df=df_delay)
    assert delay_reject["promoted"] is False
    assert delay_reject["active_version"] == ptr["active_version"]

    # Same protection for inventory_anomaly
    df_anom = generate_synthetic_stock_movements(n=300, anomaly_rate=0.05, seed=42)
    train_anomaly(reg_dir, tmp_path / "anom.md", df=df_anom, promote=True)
    a_ptr = registry.get_pointer("inventory_anomaly")
    a_meta_path = reg_dir / "inventory_anomaly" / "versions" / a_ptr["active_version"] / "metadata.json"
    a_meta = registry.verify_version("inventory_anomaly", a_ptr["active_version"])
    a_meta["selected_metrics"]["f1"] = 1.0
    a_meta_path.write_text(json.dumps(a_meta), encoding="utf-8")

    anom_reject = retrain_and_compare_anomaly(reg_dir, tmp_path / "anom.md", df=df_anom)
    assert anom_reject["promoted"] is False
    assert anom_reject["active_version"] == a_ptr["active_version"]


def test_robust_zscore_baseline_detects_outliers_and_psi_flags_drift():
    rng = np.random.default_rng(7)
    normal = rng.normal(50.0, 5.0, size=(200, len(ANOMALY_FEATURE_COLUMNS)))
    det = RobustZScoreAnomalyDetector(threshold=3.5).fit(normal)
    assert det.predict(normal[:5]).tolist() == [1, 1, 1, 1, 1]

    outlier = np.array([[500.0, 10.0, 12.0, 1.0, 2.0, 4.0]])
    assert det.predict(outlier).tolist() == [-1]

    psi_ref = {"distance_km": compute_psi_bins(rng.normal(500, 100, size=400))}
    shifted = pd.DataFrame({"distance_km": rng.normal(1800, 100, size=400)})
    drift = check_feature_drift(psi_ref, shifted, threshold=0.25)
    assert drift["drift_detected"] is True


def test_delay_cost_threshold_selection_and_3way_split_leakage():
    df = generate_synthetic_shipments(n=900, seed=42)
    train_df, val_df, test_df = chronological_3way_split(df)
    assert train_df["dispatch_date"].max() < val_df["dispatch_date"].min()
    assert val_df["dispatch_date"].max() < test_df["dispatch_date"].min()

    y_val = np.array([1, 1, 1, 0, 0, 0])
    probs = np.array([0.25, 0.65, 0.80, 0.45, 0.15, 0.05])
    low_fn_thresh, _ = select_cost_optimal_threshold(y_val, probs, fn_cost=5.0, fp_cost=1.0)
    high_fp_thresh, _ = select_cost_optimal_threshold(y_val, probs, fn_cost=1.0, fp_cost=5.0)
    assert low_fn_thresh <= 0.25
    assert high_fp_thresh >= 0.50
