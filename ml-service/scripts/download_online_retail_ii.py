"""Download script for UCI Online Retail II (CC BY 4.0)."""

import zipfile
from pathlib import Path

import requests

UCI_URL = "https://archive.ics.uci.edu/static/public/502/online+retail+ii.zip"


class ArchiveMissingWorkbookError(FileNotFoundError):
    """Raised when the downloaded Retail II zip archive contains no .xlsx file."""

    def __init__(self) -> None:
        super().__init__("No .xlsx file found inside downloaded UCI Online Retail II archive")


def download_dataset(raw_dir: Path) -> Path:
    """Download and extract UCI Online Retail II dataset to raw_dir if not cached."""
    raw_dir.mkdir(parents=True, exist_ok=True)
    zip_path = raw_dir / "online_retail_ii.zip"
    xlsx_path = raw_dir / "online_retail_II.xlsx"

    if xlsx_path.exists():
        print(f"Dataset already present at {xlsx_path}")
        return xlsx_path

    print(f"Downloading UCI Online Retail II (CC BY 4.0) from {UCI_URL}...")
    with requests.get(UCI_URL, stream=True, timeout=120) as resp:
        resp.raise_for_status()
        with zip_path.open("wb") as handle:
            for chunk in resp.iter_content(chunk_size=1024 * 256):
                if chunk:
                    handle.write(chunk)

    with zipfile.ZipFile(zip_path, "r") as zf:
        zf.extractall(raw_dir)

    candidates = list(raw_dir.glob("*.xlsx"))
    if not candidates:
        raise ArchiveMissingWorkbookError()

    extracted = candidates[0]
    if extracted != xlsx_path:
        extracted.rename(xlsx_path)

    print(f"Extracted dataset to {xlsx_path}")
    return xlsx_path


if __name__ == "__main__":
    base_dir = Path(__file__).resolve().parent.parent / "data" / "raw"
    download_dataset(base_dir)
