import json
from datetime import datetime, timezone
from pathlib import Path
import sys
import numpy as np
import pandas as pd
from sklearn.calibration import CalibratedClassifierCV, calibration_curve
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, f1_score, precision_score, recall_score, roc_auc_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

ML_ROOT = Path(__file__).resolve().parent.parent
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from app.features_v2 import DELAY_FEATURE_COLUMNS  # noqa: E402
from app.registry import ModelRegistry  # noqa: E402
from scripts.generate_synthetic_datasets import DATASET_LABEL, DEFAULT_SEED, generate_synthetic_shipments  # noqa: E402
from scripts.train_forecast import compute_psi_bins  # noqa: E402


def chronological_split(df: pd.DataFrame, train_frac: float = 0.70) -> tuple[pd.DataFrame, pd.DataFrame]:
    ordered = df.sort_values("dispatch_date").reset_index(drop=True)
    split_idx = int(len(ordered) * train_frac)
    cutoff_date = ordered.loc[split_idx, "dispatch_date"]
    train_df = ordered[ordered["dispatch_date"] < cutoff_date].copy()
    test_df = ordered[ordered["dispatch_date"] >= cutoff_date].copy()
    if len(train_df) == 0 or len(test_df) == 0:
        train_df = ordered.iloc[:split_idx].copy()
        test_df = ordered.iloc[split_idx:].copy()
    return train_df, test_df


def evaluate_classifier(y_true: np.ndarray, y_prob: np.ndarray, threshold: float = 0.5) -> dict:
    y_pred = (y_prob >= threshold).astype(int)
    frac_pos, mean_pred = calibration_curve(y_true, y_prob, n_bins=5, strategy="quantile")
    return {
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "brier_score": round(float(brier_score_loss(y_true, y_prob)), 4),
        "calibration_bins": [
            {"mean_predicted": round(float(mp), 4), "empirical_positive_rate": round(float(fp), 4)}
            for mp, fp in zip(mean_pred, frac_pos)
        ],
    }


def decide_delivery_delay_promotion(metrics_by_model: dict[str, dict]) -> dict:
    base = metrics_by_model["logistic_regression"]
    cand = metrics_by_model["xgboost_calibrated"]
    auc_gain = cand["roc_auc"] - base["roc_auc"]
    brier_ok = cand["brier_score"] <= base["brier_score"] + 0.005

    if auc_gain >= 0.02 and brier_ok:
        return {
            "selected_algorithm": "xgboost_calibrated",
            "is_baseline": False,
            "reason": f"xgboost_calibrated beat logistic_regression by +{auc_gain:.4f} ROC-AUC (Brier {cand['brier_score']:.4f} vs {base['brier_score']:.4f})",
        }
    return {
        "selected_algorithm": "logistic_regression",
        "is_baseline": True,
        "reason": f"Served logistic_regression baseline (AUC diff {auc_gain:+.4f}, Brier {cand['brier_score']:.4f} vs {base['brier_score']:.4f})",
    }


def write_delivery_delay_model_card(
    card_path: Path,
    version: str,
    decision: dict,
    metrics: dict,
    split_summary: dict,
) -> None:
    lines = [
        "# Model Card: Delivery Delay Risk Classifier (`delivery_delay`)",
        "",
        f"- **Active Version**: `{version}`",
        f"- **Served Model**: `{decision['selected_algorithm']}` (`is_baseline={decision['is_baseline']}`)",
        f"- **Dataset Label**: **`{DATASET_LABEL}`** (seeded deterministic generator, `seed={DEFAULT_SEED}`, strictly non-real synthetic shipment records)",
        f"- **Time-Based Split**: Train `{split_summary['train_rows']}` rows (`<= {split_summary['train_max_date']}`) -> Test `{split_summary['test_rows']}` rows (`>= {split_summary['test_min_date']}`)",
        f"- **Promotion Rule & Decision**: `{decision['reason']}`",
        "",
        "## Holdout Test Metrics (Chronological Split)",
        "",
        "| Model | Precision | Recall | F1 | ROC-AUC | Brier Score (Calibration) |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for name in ["logistic_regression", "xgboost_calibrated"]:
        m = metrics[name]
        tag = " **(served)**" if name == decision["selected_algorithm"] else ""
        lines.append(
            f"| {name}{tag} | {m['precision']} | {m['recall']} | {m['f1']} | {m['roc_auc']} | {m['brier_score']} |"
        )

    lines.extend(["", "## Calibration Reliability Curve (Served Model - 5 Quantile Bins)", "", "| Mean Predicted Prob | Empirical Delayed Rate |", "|---:|---:|"])
    for b in metrics[decision["selected_algorithm"]]["calibration_bins"]:
        lines.append(f"| {b['mean_predicted']} | {b['empirical_positive_rate']} |")

    card_path.parent.mkdir(parents=True, exist_ok=True)
    card_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def train_delivery_delay(
    registry_dir: Path,
    card_path: Path,
    df: pd.DataFrame | None = None,
    promote: bool = True,
) -> dict:
    data = df if df is not None else generate_synthetic_shipments(n=2400, seed=DEFAULT_SEED)
    train_df, test_df = chronological_split(data, train_frac=0.70)

    X_train = train_df[DELAY_FEATURE_COLUMNS].to_numpy(dtype=float)
    y_train = train_df["delayed"].to_numpy(dtype=int)
    X_test = test_df[DELAY_FEATURE_COLUMNS].to_numpy(dtype=float)
    y_test = test_df["delayed"].to_numpy(dtype=int)

    logreg = Pipeline(
        [
            ("scaler", StandardScaler()),
            ("clf", LogisticRegression(max_iter=1000, random_state=DEFAULT_SEED)),
        ]
    )
    logreg.fit(X_train, y_train)
    logreg_probs = logreg.predict_proba(X_test)[:, 1]

    xgb_base = XGBClassifier(
        n_estimators=180,
        max_depth=4,
        learning_rate=0.06,
        subsample=0.85,
        colsample_bytree=0.85,
        random_state=DEFAULT_SEED,
        eval_metric="logloss",
    )
    xgb_cal = CalibratedClassifierCV(estimator=xgb_base, method="sigmoid", cv=3)
    xgb_cal.fit(X_train, y_train)
    xgb_probs = xgb_cal.predict_proba(X_test)[:, 1]

    metrics = {
        "logistic_regression": evaluate_classifier(y_test, logreg_probs),
        "xgboost_calibrated": evaluate_classifier(y_test, xgb_probs),
    }
    decision = decide_delivery_delay_promotion(metrics)
    selected_name = decision["selected_algorithm"]
    selected_estimator = xgb_cal if selected_name == "xgboost_calibrated" else logreg

    feature_means = {col: float(train_df[col].mean()) for col in DELAY_FEATURE_COLUMNS}
    baseline_psi = {
        col: compute_psi_bins(train_df[col].to_numpy(dtype=float))
        for col in DELAY_FEATURE_COLUMNS
    }
    split_summary = {
        "train_rows": int(len(train_df)),
        "test_rows": int(len(test_df)),
        "train_max_date": str(train_df["dispatch_date"].max().date()),
        "test_min_date": str(test_df["dispatch_date"].min().date()),
        "positive_rate_test": round(float(y_test.mean()), 4),
    }

    version = datetime.now(timezone.utc).strftime("v%Y%m%d%H%M%S%f")
    artifact = {
        "estimator": selected_estimator,
        "feature_columns": DELAY_FEATURE_COLUMNS,
        "feature_means": feature_means,
        "is_synthetic": True,
        "dataset_label": DATASET_LABEL,
    }
    selected_metrics_flat = {
        k: v
        for k, v in metrics[selected_name].items()
        if isinstance(v, (int, float))
    }

    registry = ModelRegistry(registry_dir)
    registry.save_version(
        model_name="delivery_delay",
        version=version,
        artifact=artifact,
        metadata={
            "algorithm": selected_name,
            "is_baseline": decision["is_baseline"],
            "is_synthetic": True,
            "dataset_label": DATASET_LABEL,
            "seed": DEFAULT_SEED,
            "decision": decision,
            "split_summary": split_summary,
            "metrics": {
                name: {k: v for k, v in m.items() if isinstance(v, (int, float))}
                for name, m in metrics.items()
            },
            "calibration_bins": metrics[selected_name]["calibration_bins"],
            "selected_metrics": selected_metrics_flat,
            "baseline_psi": baseline_psi,
        },
    )

    if promote:
        ptr = registry.get_pointer("delivery_delay")
        registry.promote_cas("delivery_delay", version, expected_cas_seq=ptr["cas_seq"])
        write_delivery_delay_model_card(card_path, version, decision, metrics, split_summary)

    return {
        "version": version,
        "algorithm": selected_name,
        "decision": decision,
        "metrics": metrics,
        "split_summary": split_summary,
    }


if __name__ == "__main__":
    result = train_delivery_delay(
        ML_ROOT / "registry",
        ML_ROOT / "docs" / "model_cards" / "delivery_delay.md",
        promote=True,
    )
    print(json.dumps({"synthetic": True, "dataset_label": DATASET_LABEL, **result}, indent=2))
