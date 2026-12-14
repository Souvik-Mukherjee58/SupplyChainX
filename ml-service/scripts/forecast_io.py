"""Streaming XLSX XML reader and forecast model card facade."""

import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from xml.etree import ElementTree

import pandas as pd

from scripts.model_cards import write_model_card

__all__ = ["load_excel_fast", "write_model_card"]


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
    except (ValueError, OverflowError):
        return serial_str


def _read_shared_strings(zf: zipfile.ZipFile) -> list[str]:
    shared_strings: list[str] = []
    if "xl/sharedStrings.xml" not in zf.namelist():
        return shared_strings
    with zf.open("xl/sharedStrings.xml") as ssf:
        for _event, elem in ElementTree.iterparse(ssf, events=("end",)):
            if elem.tag.endswith("}si"):
                parts = [t.text or "" for t in elem.iter() if t.tag.endswith("}t")]
                shared_strings.append("".join(parts))
                elem.clear()
    return shared_strings


def _extract_cell_value(
    cell: ElementTree.Element,
    shared_strings: list[str],
    date_col_idx: int | None,
    cidx: int,
) -> str | None:
    ctype = cell.attrib.get("t")
    val_elem = next((child for child in cell if child.tag.endswith("}v")), None)
    raw_val = val_elem.text if val_elem is not None else None
    if raw_val is None:
        return None
    if ctype == "s":
        return shared_strings[int(raw_val)]
    if date_col_idx is not None and cidx == date_col_idx:
        return _excel_serial_to_iso(raw_val)
    return raw_val


def _parse_sheet_row(
    row_elem: ElementTree.Element,
    shared_strings: list[str],
    headers: list[str] | None,
    date_col_idx: int | None,
) -> list[str | None]:
    row_vals: list[str | None] = [None] * (len(headers) if headers else 8)
    for cell in row_elem:
        cidx = _col_index(cell.attrib.get("r", "A1"))
        if cidx >= len(row_vals):
            row_vals.extend([None] * (cidx - len(row_vals) + 1))
        row_vals[cidx] = _extract_cell_value(cell, shared_strings, date_col_idx, cidx)
    return row_vals


def _parse_sheet(
    zf: zipfile.ZipFile,
    sheet_file: str,
    shared_strings: list[str],
) -> pd.DataFrame | None:
    rows: list[list[str | None]] = []
    headers: list[str] | None = None
    date_col_idx: int | None = None
    with zf.open(sheet_file) as sf:
        for _event, elem in ElementTree.iterparse(sf, events=("end",)):
            if not elem.tag.endswith("}row"):
                continue
            row_vals = _parse_sheet_row(elem, shared_strings, headers, date_col_idx)
            if headers is None:
                headers = [str(v).strip() if v else f"col_{i}" for i, v in enumerate(row_vals)]
                if "InvoiceDate" in headers:
                    date_col_idx = headers.index("InvoiceDate")
            else:
                rows.append(row_vals[: len(headers)])
            elem.clear()
    if headers and rows:
        return pd.DataFrame(rows, columns=headers)
    return None


def load_excel_fast(xlsx_path: Path) -> pd.DataFrame:
    """Load Retail II workbook using cached CSV when available or streaming XML parser."""
    cache_csv = xlsx_path.with_suffix(".cached.csv")
    if cache_csv.exists():
        print(f"Loading cached CSV {cache_csv}...", flush=True)
        return pd.read_csv(cache_csv)

    print(f"Fast-streaming XLSX XML {xlsx_path}...", flush=True)
    with zipfile.ZipFile(xlsx_path, "r") as zf:
        shared_strings = _read_shared_strings(zf)
        sheet_files = sorted(
            name
            for name in zf.namelist()
            if name.startswith("xl/worksheets/sheet") and name.endswith(".xml")
        )
        frames = [
            frame
            for sheet_file in sheet_files
            if (frame := _parse_sheet(zf, sheet_file, shared_strings)) is not None
        ]

    full_df = pd.concat(frames, ignore_index=True)
    full_df.to_csv(cache_csv, index=False)
    return full_df
