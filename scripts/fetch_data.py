"""Download the crop recommendation dataset into data/raw/.

Usage:
    python scripts/fetch_data.py
"""

from __future__ import annotations

import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from cropwise.config import RAW_CSV, RAW_DIR  # noqa: E402

MIRRORS = [
    "https://raw.githubusercontent.com/Gladiator07/Harvestify/master/Data-processed/crop_recommendation.csv",
    "https://raw.githubusercontent.com/atharvaingle/crop-recommendation-dataset/main/Crop_recommendation.csv",
]


def main() -> int:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    for url in MIRRORS:
        try:
            with urllib.request.urlopen(url, timeout=30) as response:
                payload = response.read()
            if len(payload) < 10_000:
                raise ValueError(f"payload too small ({len(payload)} bytes)")
            RAW_CSV.write_bytes(payload)
            print(f"Downloaded {len(payload):,} bytes -> {RAW_CSV}")
            return 0
        except Exception as exc:  # noqa: BLE001 - try the next mirror
            print(f"Mirror failed ({type(exc).__name__}: {exc}): {url}")
    print("All mirrors failed. Download Crop_recommendation.csv manually into data/raw/.")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
