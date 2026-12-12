from datetime import datetime, timedelta
from pathlib import Path
import xml.etree.ElementTree as ET
import zipfile
import pandas as pd

from app.data_validation import BULK_ORDER_CAP
from app.features import MIN_ACTIVE_WEEKS, MIN_MEAN_WEEKLY_QTY, MIN_SPAN_WEEKS

RANDOM_SEED = 42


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
        "- **Secondary Metrics**: `uncapped_wape` (evaluated against uncapped actuals), `MAE`, `RMSE` (`sMAPE` reported only)",
        "- **Prediction Interval Calibration**: Out-of-sample `q10`/`q90` computed strictly from prior folds `< k` and evaluated on fold `k` (folds 2–4; fold 1 skipped), lower bounds clipped at `0`.",
        "- **Granularity & Target Transform**: Weekly SKU demand (`W-MON`), `log1p` target for tree models",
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

