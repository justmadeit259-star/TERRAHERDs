"""Project-wide paths and constants."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
# Load SECRET_KEY (and optional overrides) from the repo-root .env file.
# Real environment variables win over .env, which keeps tests and deployments
# in control of their own configuration.
load_dotenv(ROOT / ".env", override=False)


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _env_list(name: str, default: str) -> list[str]:
    raw = os.getenv(name, default)
    return [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]


# Round 13: interactive API docs (/docs, /redoc, /openapi.json) are only
# exposed when DEBUG is explicitly enabled. They are off by default.
DEBUG = _env_bool("DEBUG", False)

# Strict CORS: only the app's own exact origins (comma-separated override).
# CORS_ORIGINS is canonical; ALLOWED_ORIGINS is accepted as an alias for hosts
# and deployment templates that use that name.
DEFAULT_CORS_ORIGINS = "http://127.0.0.1:8000,http://localhost:8000"
CORS_ORIGINS = _env_list(
    "CORS_ORIGINS",
    (os.getenv("ALLOWED_ORIGINS") or "").strip() or DEFAULT_CORS_ORIGINS,
)

LOG_DIR = ROOT / "logs"
BACKUP_DIR = ROOT / "backups"

DATA_DIR = ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
ARTIFACT_DIR = ROOT / "artifacts"
WEB_DIR = ROOT / "web"

RAW_CSV = RAW_DIR / "crop_recommendation.csv"
MODEL_PATH = ARTIFACT_DIR / "model.joblib"
METRICS_PATH = ARTIFACT_DIR / "metrics.json"

RAW_FEATURES = ["N", "P", "K", "temperature", "humidity", "ph", "rainfall"]
TARGET = "label"

RANDOM_STATE = 42
CV_FOLDS = 5

# Fixed agronomic reference scales, used to normalise nutrients without
# leaking dataset statistics into the feature transform.
NUTRIENT_SCALE = {"N": 140.0, "P": 145.0, "K": 205.0}

# Suitability floor: crops below this probability are never recommended.
MIN_SUITABILITY = 0.001
