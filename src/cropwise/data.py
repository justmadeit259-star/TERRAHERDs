"""Dataset loading and validation."""

from __future__ import annotations

import pandas as pd

from .config import RAW_CSV, RAW_FEATURES, TARGET


class DatasetError(RuntimeError):
    """Raised when the training data does not meet expectations."""


def load_raw() -> pd.DataFrame:
    if not RAW_CSV.exists():
        raise DatasetError(
            f"Training data not found at {RAW_CSV}. "
            "Run `python scripts/fetch_data.py` to download it."
        )
    df = pd.read_csv(RAW_CSV)
    validate(df)
    return df


def validate(df: pd.DataFrame) -> None:
    missing = [c for c in [*RAW_FEATURES, TARGET] if c not in df.columns]
    if missing:
        raise DatasetError(f"Missing required columns: {missing}")

    if df.isna().any().any():
        raise DatasetError("Dataset contains null values.")

    if len(df) < 100:
        raise DatasetError(f"Dataset too small to train on ({len(df)} rows).")

    if df[TARGET].nunique() < 2:
        raise DatasetError("Target column needs at least two distinct crops.")

    # Physical sanity bounds — catches unit errors (e.g. pH logged as 65).
    bounds = {
        "N": (0, 1000),
        "P": (0, 1000),
        "K": (0, 2000),
        "temperature": (-20, 60),
        "humidity": (0, 100),
        "ph": (0, 14),
        "rainfall": (0, 5000),
    }
    for col, (lo, hi) in bounds.items():
        if df[col].min() < lo or df[col].max() > hi:
            raise DatasetError(
                f"Column {col!r} outside physical bounds [{lo}, {hi}]: "
                f"min={df[col].min()}, max={df[col].max()}"
            )


def load_dataset() -> tuple[pd.DataFrame, pd.Series]:
    df = load_raw()
    X = df[RAW_FEATURES].copy()
    y = df[TARGET].astype(str).str.strip().str.lower()
    return X, y


def dataset_summary(df: pd.DataFrame) -> dict:
    return {
        "rows": int(len(df)),
        "crops": int(df[TARGET].nunique()),
        "features": list(RAW_FEATURES),
        "rows_per_crop": {k: int(v) for k, v in df[TARGET].value_counts().sort_index().items()},
    }
