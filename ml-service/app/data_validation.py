from typing import Any
import pandas as pd

REQUIRED_COLUMNS = {"Invoice", "StockCode", "Description", "Quantity", "InvoiceDate", "Price"}


def validate_retail_dataframe(df: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, Any]]:
    missing = REQUIRED_COLUMNS - set(df.columns)
    if missing:
        raise ValueError(f"Missing required columns: {sorted(missing)}")

    initial_rows = len(df)
    work = df.copy()

    work["Invoice"] = work["Invoice"].astype(str).str.strip()
    work["StockCode"] = work["StockCode"].astype(str).str.strip()

    cancel_mask = work["Invoice"].str.upper().str.startswith("C")
    dropped_cancellations = int(cancel_mask.sum())
    work = work[~cancel_mask]

    work["InvoiceDate"] = pd.to_datetime(work["InvoiceDate"], errors="coerce")
    work["Quantity"] = pd.to_numeric(work["Quantity"], errors="coerce")
    work["Price"] = pd.to_numeric(work["Price"], errors="coerce")

    null_mask = (
        work["InvoiceDate"].isna()
        | work["Quantity"].isna()
        | work["Price"].isna()
        | (work["StockCode"] == "")
        | (work["StockCode"] == "nan")
    )
    dropped_nulls = int(null_mask.sum())
    work = work[~null_mask]

    non_pos_mask = (work["Quantity"] <= 0) | (work["Price"] <= 0)
    dropped_non_positive = int(non_pos_mask.sum())
    work = work[~non_pos_mask]

    work["Quantity"] = work["Quantity"].astype(int)
    work = work.sort_values("InvoiceDate").reset_index(drop=True)

    report = {
        "initial_rows": initial_rows,
        "cleaned_rows": len(work),
        "dropped_cancellations": dropped_cancellations,
        "dropped_nulls": dropped_nulls,
        "dropped_non_positive": dropped_non_positive,
        "min_date": work["InvoiceDate"].min().isoformat() if len(work) else None,
        "max_date": work["InvoiceDate"].max().isoformat() if len(work) else None,
        "unique_skus": int(work["StockCode"].nunique()) if len(work) else 0,
    }
    return work, report

