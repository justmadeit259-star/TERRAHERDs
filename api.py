"""FastAPI service for TerraHerd.

Run with:
    uvicorn cropwise.api:app --reload

Round 13 security & performance hardening lives here and in ``auth.py`` /
``database.py`` / ``logging_config.py`` / ``cache.py``:
- HttpOnly cookie sessions (short access JWT + rotating refresh token stored as
  a SHA-256 hash in the ``sessions`` table) and a double-submit CSRF token for
  every unsafe request made with a session cookie;
- strict Pydantic schemas (``extra="forbid"``, bounded numbers), strict CORS,
  security headers + CSP, 1 MB request body cap, gzip, request ids, rotating
  logs and a global exception handler that never leaks internals;
- per-IP rate limits (slowapi) plus per-account lockout (5 failures -> 15 min);
- short TTL caches for /api/recommend and /api/economics/summary, and
  limit/offset pagination for the saved-item lists.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import math
import os
import re
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timezone
from functools import lru_cache
from typing import Any, Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, model_validator
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from . import __version__
from .animal import (
    ANIMAL_DEFAULTS,
    ANIMAL_TYPE_ERROR,
    animal_catalogue,
    custom_animal_defaults,
    normalize_animal_type,
    parse_custom_animal_type,
    recommend_animals,
    recommend_custom_animal,
)
from .auth import (
    create_access_token,
    decode_access_token,
    hash_password,
    hash_token,
    new_csrf_token,
    new_refresh_token,
    password_policy_error,
    refresh_expire_days,
    session_expiry,
    token_expire_minutes,
    verify_password,
)
from .cache import economics_cache, recommend_cache
from .config import CORS_ORIGINS, DEBUG, METRICS_PATH, ROOT, WEB_DIR
from .database import (
    DEFAULT_PAGE_LIMIT,
    LOCKOUT_MINUTES,
    MAX_PAGE_LIMIT,
    add_animal_farm,
    add_custom_animal,
    add_custom_crop,
    add_farm,
    count_animal_farms,
    count_custom_animals,
    count_custom_crops,
    count_farms,
    create_session,
    create_user,
    custom_animal_names,
    custom_crop_names,
    delete_animal_farm,
    delete_custom_animal,
    delete_custom_crop,
    delete_farm,
    get_custom_animal,
    get_session,
    get_session_by_prev_refresh_hash,
    get_session_by_refresh_hash,
    get_user_by_id,
    get_user_by_name,
    init_db,
    list_animal_farms,
    list_custom_animals,
    list_custom_crops,
    list_farms,
    lock_remaining_seconds,
    parse_timestamp,
    ping,
    register_failed_login,
    reset_login_failures,
    revoke_all_sessions,
    revoke_session,
    rotate_session,
    update_preferences,
)
from .economics import CROP_PROFILES, SOURCE_NOTE, catalogue
from .farm_economics import build_economics_summary
from .logging_config import (
    access_logger,
    app_logger,
    client_ip,
    log_security,
    request_id_var,
    setup_logging,
)
from .recommend import CropRecommender
from .rotation import build_rotation_plan

setup_logging()
PROCESS_START = time.monotonic()

app = FastAPI(
    title="TerraHerd API",
    version=__version__,
    description="AI-based smart crop recommendation with an economic decision layer and livestock planner.",
    # Interactive docs are a development convenience only (DEBUG=1).
    docs_url="/docs" if DEBUG else None,
    redoc_url="/redoc" if DEBUG else None,
    openapi_url="/openapi.json" if DEBUG else None,
)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
ACCESS_COOKIE = "cw_access"
REFRESH_COOKIE = "cw_refresh"
CSRF_COOKIE = "cw_csrf"
CSRF_HEADER = "X-CSRF-Token"
REFRESH_COOKIE_PATH = "/api/auth"
UNSAFE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

MAX_BODY_BYTES = 1_000_000  # 1 MB request cap
GZIP_MINIMUM_SIZE = 1000

RATE_LIMIT_DETAIL = "Too many requests. Please wait a moment and try again."
CSRF_ERROR_DETAIL = "Invalid or missing CSRF token."
SESSION_EXPIRED_DETAIL = "Your session has expired. Please sign in again."
LOGIN_FAILED_DETAIL = "Incorrect name or password."

SECURITY_HEADERS: tuple[tuple[str, str], ...] = (
    ("X-Content-Type-Options", "nosniff"),
    ("X-Frame-Options", "DENY"),
    ("Referrer-Policy", "strict-origin-when-cross-origin"),
    ("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()"),
    (
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' "
        "https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; "
        "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; "
        "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    ),
)


def _root_index_csp() -> str:
    """CSP for the single-file root page: allow its one inline script by hash."""
    base = dict(SECURITY_HEADERS)["Content-Security-Policy"]
    try:
        html = (ROOT / "index.html").read_bytes().decode("utf-8")
    except (OSError, UnicodeDecodeError):
        return base
    match = re.search(
        r"<script(?:\s[^>]*)?>(.*?)</script>", html, re.DOTALL | re.IGNORECASE
    )
    if not match:
        return base
    digest = hashlib.sha256(match.group(1).encode("utf-8")).digest()
    token = base64.b64encode(digest).decode("ascii")
    return base.replace("script-src 'self'", f"script-src 'self' 'sha256-{token}'", 1)


ROOT_INDEX_CSP = _root_index_csp()


_STATIC_SUFFIXES = (
    ".js", ".css", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico",
    ".mp4", ".webm", ".woff", ".woff2", ".ttf", ".map", ".txt", ".json",
)
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{8,64}$")
_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

# ---------------------------------------------------------------------------
# Rate limiting (slowapi): per-IP limits on auth + compute endpoints
# ---------------------------------------------------------------------------
def _rate_limit_key(request: Request) -> str:
    """Client IP for rate limiting, shared with sessions and security logs.

    Direct connections use the socket peer address. When the app runs behind a
    trusted reverse proxy, set CROPWISE_TRUST_PROXY=1 so the first
    X-Forwarded-For hop identifies the real client everywhere.
    """
    ip = client_ip(request)
    return ip if ip and ip != "-" else get_remote_address(request)


limiter = Limiter(
    key_func=_rate_limit_key,
    enabled=os.getenv("CROPWISE_RATE_LIMIT", "1").strip().lower() not in ("0", "false", "no", "off"),
)


# ---------------------------------------------------------------------------
# Pure-ASGI middleware: request id + security headers + access log + cache
# ---------------------------------------------------------------------------
def _request_is_https(scope: Scope) -> bool:
    if scope.get("scheme") == "https":
        return True
    proto = Headers(scope=scope).get("x-forwarded-proto", "")
    return proto.split(",")[0].strip().lower() == "https"


class SecurityAndLoggingMiddleware:
    """Outer middleware: request ids, security headers, cache policy, access log."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = time.perf_counter()
        method = scope.get("method", "GET")
        path = scope.get("path", "")
        headers_in = Headers(scope=scope)
        incoming_id = headers_in.get("x-request-id", "")
        request_id = incoming_id if _REQUEST_ID_RE.match(incoming_id) else uuid.uuid4().hex[:16]
        state = scope.setdefault("state", {})
        state["request_id"] = request_id
        ctx_token = request_id_var.set(request_id)
        status_code = 500
        https = _request_is_https(scope)
        is_api = path.startswith("/api/")
        is_static = (
            method in ("GET", "HEAD")
            and (path.startswith("/assets/") or path.lower().endswith(_STATIC_SUFFIXES))
            and not path.startswith("/api/")
        )

        async def send_wrapper(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = int(message["status"])
                headers = MutableHeaders(scope=message)
                headers["X-Request-ID"] = request_id
                for name, value in SECURITY_HEADERS:
                    if name == "Content-Security-Policy" and path == "/":
                        value = ROOT_INDEX_CSP
                    headers[name] = value
                if https:
                    headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
                if is_api:
                    headers.setdefault("Cache-Control", "no-store")
                elif is_static:
                    headers.setdefault("Cache-Control", "public, max-age=86400")
                elif method in ("GET", "HEAD") and path in ("/", "/index.html"):
                    headers.setdefault("Cache-Control", "no-cache")
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            duration_ms = (time.perf_counter() - started) * 1000.0
            access_logger.info(
                "%s %s -> %s %.1fms", method, path, status_code, duration_ms
            )
            request_id_var.reset(ctx_token)


class BodySizeLimitMiddleware:
    """Reject request bodies larger than ``max_bytes`` with a clean 413 JSON.

    The body is read in chunks up to the limit (so chunked uploads without a
    Content-Length header are still capped) and replayed to the app. Anything
    larger gets ``{"detail": "Request body too large..."}`` instead of being
    parsed.
    """

    def __init__(self, app: ASGIApp, max_bytes: int = MAX_BODY_BYTES) -> None:
        self.app = app
        self.max_bytes = int(max_bytes)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        declared = headers.get("content-length")
        too_large = False
        if declared:
            try:
                too_large = int(declared) > self.max_bytes
            except ValueError:
                too_large = False
        body = b""
        if not too_large and scope.get("method") not in ("GET", "HEAD", "OPTIONS"):
            chunks: list[bytes] = []
            total = 0
            while True:
                message = await receive()
                if message["type"] != "http.request":
                    # Client disconnected before sending the body.
                    return
                chunk = message.get("body", b"") or b""
                total += len(chunk)
                if total > self.max_bytes:
                    too_large = True
                    break
                chunks.append(chunk)
                if not message.get("more_body", False):
                    break
            body = b"".join(chunks)

        if too_large:
            payload = json.dumps(
                {"detail": f"Request body too large. The limit is {self.max_bytes // 1000} KB."}
            ).encode("utf-8")
            await send(
                {
                    "type": "http.response.start",
                    "status": 413,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"content-length", str(len(payload)).encode("latin-1")),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": payload, "more_body": False})
            return

        body_sent = False

        async def replay_receive() -> Message:
            nonlocal body_sent
            if not body_sent:
                body_sent = True
                return {"type": "http.request", "body": body, "more_body": False}
            return await receive()

        await self.app(scope, replay_receive, send)


# Middleware registration: last added = outermost.
app.add_middleware(BodySizeLimitMiddleware, max_bytes=MAX_BODY_BYTES)
app.add_middleware(GZipMiddleware, minimum_size=GZIP_MINIMUM_SIZE)
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-CSRF-Token", "X-Request-ID", "Authorization", "Accept"],
    expose_headers=["X-Request-ID", "X-Cache"],
    max_age=600,
)
app.add_middleware(SecurityAndLoggingMiddleware)
app.state.limiter = limiter


# ---------------------------------------------------------------------------
# Exception handlers: clean JSON to clients, details only in logs
# ---------------------------------------------------------------------------
def _request_id(request: Request) -> str:
    try:
        rid = getattr(request.state, "request_id", None)
        if rid:
            return str(rid)
    except Exception:  # pragma: no cover - defensive
        pass
    return request_id_var.get()


@app.exception_handler(RateLimitExceeded)
async def rate_limit_handler(request: Request, exc: RateLimitExceeded) -> JSONResponse:
    log_security("rate_limited", request, limit=getattr(exc, "detail", "rate limit"))
    return JSONResponse(
        status_code=429,
        content={"detail": RATE_LIMIT_DETAIL},
        headers={"Retry-After": "60", "X-Request-ID": _request_id(request)},
    )


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    # Never echo raw input values (they may contain passwords); keep field path,
    # message and type so the frontend can still map errors to inputs.
    errors: list[dict[str, Any]] = []
    for err in exc.errors():
        loc = []
        for part in err.get("loc", ()):
            loc.append(part if isinstance(part, (str, int)) else str(part))
        msg = str(err.get("msg", "Invalid value."))
        if msg.startswith("JSON decode error"):
            msg = "Malformed JSON body."
        errors.append({"loc": loc, "msg": msg[:200], "type": str(err.get("type", "value_error"))[:80]})
    return JSONResponse(
        status_code=422,
        content={"detail": errors},
        headers={"X-Request-ID": _request_id(request)},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    rid = _request_id(request)
    # Full stack trace goes to logs/app.log only.
    app_logger.error(
        "Unhandled error on %s %s [request_id=%s]", request.method, request.url.path, rid,
        exc_info=exc,
    )
    headers = {"X-Request-ID": rid, **dict(SECURITY_HEADERS)}
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error. Please try again later.", "request_id": rid},
        headers=headers,
    )


@lru_cache(maxsize=1)
def get_recommender() -> CropRecommender:
    try:
        return CropRecommender()
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Model artifact missing. Run `python -m cropwise.train` first.",
        ) from exc


# ---------------------------------------------------------------------------
# Strict Pydantic schemas (extra fields rejected, NaN/Infinity rejected)
# ---------------------------------------------------------------------------
class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class SoilInput(StrictModel):
    N: float = Field(90, ge=0, le=300, description="Nitrogen, kg/ha")
    P: float = Field(42, ge=0, le=300, description="Phosphorus, kg/ha")
    K: float = Field(43, ge=0, le=400, description="Potassium, kg/ha")
    temperature: float = Field(26.0, ge=-20, le=60, description="Mean temperature, °C")
    humidity: float = Field(72.0, ge=0, le=100, description="Relative humidity, %")
    ph: float = Field(6.5, ge=0, le=14, description="Soil pH")
    rainfall: float = Field(120.0, ge=0, le=3000, description="Seasonal rainfall, mm")

    irrigation_mm: float = Field(0.0, ge=0, le=2000, description="Planned irrigation, mm")
    previous_crop: str | None = Field(None, max_length=60, description="Last crop grown on the plot")
    market_pressure: float = Field(
        0.0, ge=-1.0, le=1.0, description="Signed demand nudge, -1 (weak) to +1 (strong)"
    )
    top_k: int = Field(5, ge=1, le=10)
    profit_weight: float = Field(
        0.5, ge=0.0, le=1.0,
        description="0 = rank on agronomy alone, 1 = rank on economics alone",
    )


def _animal_defaults(data: Any) -> Any:
    """Fill omitted animal fields from the chosen livestock type's defaults.

    Custom animals (``custom:<id>``) are left untouched here: their defaults
    depend on the owner's saved record, so the endpoint resolves them after
    authentication and ownership checks.
    """
    if isinstance(data, dict):
        raw_type = data.get("animal_type")
        if parse_custom_animal_type(raw_type) is not None:
            return data
        key = normalize_animal_type(raw_type) or "cow_buffalo"
        defaults = ANIMAL_DEFAULTS[key]
        return {**defaults, **{k: v for k, v in data.items() if v is not None}}
    return data


class AnimalInput(StrictModel):
    animal_type: str = Field("cow_buffalo", max_length=40, description="cow_buffalo, poultry, goat or custom:<id>")
    herd_size: int = Field(4, ge=1, le=500, description="Number of animals / birds")
    shed_area_sqft: float = Field(160, ge=0, le=200000, description="Shed area, sq ft")
    feed_cost_per_day: float = Field(
        650, ge=0, le=1_000_000, description="Daily feed budget, ₹ per day"
    )
    water_liters: float = Field(360, ge=0, le=500_000, description="Water available, L/day")
    temperature_c: float = Field(26, ge=-20, le=60, description="Ambient temperature, °C")

    @model_validator(mode="before")
    @classmethod
    def fill_defaults(cls, data: Any) -> Any:
        return _animal_defaults(data)


class AnimalFarmInput(StrictModel):
    farm_name: str | None = Field(None, max_length=80)
    animal_type: str = Field(max_length=40)
    herd_size: int = Field(4, ge=1, le=500)
    shed_area_sqft: float = Field(160, ge=0, le=200000)
    feed_cost_per_day: float = Field(650, ge=0, le=1_000_000)
    water_liters: float = Field(360, ge=0, le=500_000)
    temperature_c: float = Field(26, ge=-20, le=60)
    monthly_profit_est: float | None = Field(None, ge=-1_000_000_000, le=1_000_000_000)

    @model_validator(mode="before")
    @classmethod
    def fill_defaults(cls, data: Any) -> Any:
        return _animal_defaults(data)


class CustomCropInput(StrictModel):
    name: str = Field(min_length=1, max_length=40, description="Crop name shown in the picker")
    category: str = Field(min_length=1, max_length=30, description="Crop family / category")
    water_need: float = Field(ge=0, le=5000, description="Seasonal water need, mm")
    duration_days: int = Field(ge=1, le=1095, description="Crop cycle length, days")
    ideal_ph_min: float = Field(ge=0, le=14, description="Lowest ideal soil pH")
    ideal_ph_max: float = Field(ge=0, le=14, description="Highest ideal soil pH")
    est_profit_per_ha: float = Field(
        ge=-10_000_000, le=100_000_000,
        description="Estimated net profit, ₹ per hectare",
    )


class CustomAnimalInput(StrictModel):
    name: str = Field(min_length=1, max_length=40, description="Animal name shown in the picker")
    category: str = Field(min_length=1, max_length=30, description="Purpose / category, e.g. Dairy")
    daily_feed_cost: float = Field(
        ge=0, le=100_000, description="Feed cost per unit, ₹ per day"
    )
    daily_water_l: float = Field(
        ge=0, le=10_000, description="Water need per unit, litres per day"
    )
    shed_area_per_unit_sqft: float = Field(
        ge=0, le=10_000, description="Shed space per unit, sq ft"
    )
    est_monthly_profit_per_unit: float = Field(
        ge=-10_000_000, le=10_000_000,
        description="Estimated net profit per unit, ₹ per month",
    )


class Preset(BaseModel):
    name: str
    description: str
    soil: dict


PRESETS: list[Preset] = [
    Preset(
        name="Alluvial rice belt",
        description="High rainfall, heavy nitrogen, near-neutral pH — Gangetic plain.",
        soil={"N": 92, "P": 44, "K": 42, "temperature": 24.5, "humidity": 84,
              "ph": 6.6, "rainfall": 230, "irrigation_mm": 120},
    ),
    Preset(
        name="Semi-arid pulse plot",
        description="Low rainfall, warm, slightly alkaline — Deccan plateau.",
        soil={"N": 22, "P": 60, "K": 30, "temperature": 29.0, "humidity": 42,
              "ph": 7.8, "rainfall": 62, "irrigation_mm": 40},
    ),
    Preset(
        name="Horticulture orchard",
        description="Moderate rainfall, cool nights, good potassium — hill slopes.",
        soil={"N": 60, "P": 52, "K": 130, "temperature": 19.0, "humidity": 78,
              "ph": 6.2, "rainfall": 140, "irrigation_mm": 200},
    ),
    Preset(
        name="Degraded acidic soil",
        description="Acidic, nitrogen-poor, erratic rainfall — needs corrective action.",
        soil={"N": 12, "P": 18, "K": 24, "temperature": 27.5, "humidity": 66,
              "ph": 4.9, "rainfall": 95, "irrigation_mm": 0},
    ),
]


# ---------------------------------------------------------------------------
# Public reference + compute endpoints
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health() -> JSONResponse:
    """Liveness + readiness: uptime and a real SQLite ``SELECT 1`` probe."""
    db_ok = ping()
    body = {
        "status": "ok" if db_ok else "error",
        "version": __version__,
        "uptime_seconds": round(time.monotonic() - PROCESS_START, 1),
        "database": "ok" if db_ok else "unavailable",
        "time": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    return JSONResponse(status_code=200 if db_ok else 503, content=body)


@app.get("/api/crops")
def crops() -> dict:
    return {"count": len(CROP_PROFILES), "source_note": SOURCE_NOTE, "crops": catalogue()}


@app.get("/api/metrics")
def metrics() -> dict:
    if not METRICS_PATH.exists():
        raise HTTPException(status_code=503, detail="metrics.json not found; train the model first.")
    return json.loads(METRICS_PATH.read_text(encoding="utf-8"))


@app.get("/api/presets")
def presets() -> dict:
    return {"presets": [p.model_dump() for p in PRESETS]}


@app.get("/api/animals")
def animals() -> dict:
    """Supported livestock types and their starting points (public reference)."""
    return {"animals": animal_catalogue()}


@app.post("/api/recommend")
@limiter.limit("300/minute")
def recommend(request: Request, payload: SoilInput, response: Response) -> dict:
    key = ("recommend", payload.model_dump_json())
    cached = recommend_cache.get(key)
    if cached is not None:
        response.headers["X-Cache"] = "HIT"
        return cached
    response.headers["X-Cache"] = "MISS"

    engine = get_recommender()
    soil = {k: float(getattr(payload, k)) for k in
            ("N", "P", "K", "temperature", "humidity", "ph", "rainfall")}

    results = engine.recommend(
        soil,
        top_k=payload.top_k,
        irrigation_mm=payload.irrigation_mm,
        previous_crop=payload.previous_crop,
        market_pressure=payload.market_pressure,
        profit_weight=payload.profit_weight,
    )
    diagnosis = engine.diagnose(soil)

    result = {
        "model": engine.model_name,
        "input": soil,
        "context": {
            "irrigation_mm": payload.irrigation_mm,
            "previous_crop": payload.previous_crop,
            "market_pressure": payload.market_pressure,
        },
        "diagnosis": diagnosis.as_dict(),
        "recommendations": [r.as_dict() for r in results],
    }
    recommend_cache.set(key, result)
    return result


# ---------------------------------------------------------------------------
# Accounts, preferences and saved farms (SQLite + bcrypt + cookie sessions)
# Round 9: accounts are name + password only — no email is collected or verified.
# ---------------------------------------------------------------------------
init_db()

NAME_TAKEN_DETAIL = "This name is already taken. Please choose a different name."
NAME_TAKEN_DB_DETAIL = "This name is already taken. Please choose a different name."

SUPPORTED_LANGUAGES = {
    "hi", "bn", "mr", "te", "ta", "gu", "kn",
    "en", "es", "fr", "de", "pt", "it", "nl", "ru", "ar", "zh-CN", "ja", "ko", "tr", "id",
}
AREA_UNITS = {"ha", "acre", "bigha"}
MONEY_FORMATS = {"lakh", "full"}
UNIT_SYSTEMS = {"metric", "imperial"}
BOOL_PREFERENCES = {"sound_enabled", "music_enabled", "animated_background"}


class RegisterInput(StrictModel):
    name: str = Field(max_length=200)
    password: str = Field(max_length=200)
    language: str | None = Field(None, max_length=16)
    area_unit: str | None = Field(None, max_length=16)
    money_format: str | None = Field(None, max_length=16)
    default_preset: str | None = Field(None, max_length=80)
    sound_enabled: bool | None = None
    music_enabled: bool | None = None
    units: str | None = Field(None, max_length=16)
    animated_background: bool | None = None


class LoginInput(StrictModel):
    password: str = Field(max_length=200)
    # `identifier` is preferred; `name` is accepted as an alias. Email sign-in
    # was removed in round 9 — accounts are looked up by name only.
    identifier: str | None = Field(None, max_length=80)
    name: str | None = Field(None, max_length=80)


class PreferencesInput(StrictModel):
    language: str | None = Field(None, max_length=16)
    area_unit: str | None = Field(None, max_length=16)
    money_format: str | None = Field(None, max_length=16)
    default_preset: str | None = Field(None, max_length=80)
    sound_enabled: bool | None = None
    music_enabled: bool | None = None
    units: str | None = Field(None, max_length=16)
    animated_background: bool | None = None


class FarmInput(StrictModel):
    name: str | None = Field(None, max_length=80)
    N: float = Field(ge=0, le=300, description="Nitrogen, kg/ha")
    P: float = Field(ge=0, le=300, description="Phosphorus, kg/ha")
    K: float = Field(ge=0, le=400, description="Potassium, kg/ha")
    ph: float = Field(ge=0, le=14, description="Soil pH")
    temperature: float = Field(ge=-20, le=60, description="Mean temperature, °C")
    humidity: float = Field(ge=0, le=100, description="Relative humidity, %")
    rainfall: float = Field(ge=0, le=3000, description="Seasonal rainfall, mm")
    previous_crop: str | None = Field(None, max_length=60)
    irrigation_mm: float = Field(0.0, ge=0, le=2000)


def public_user(user: dict[str, Any]) -> dict[str, Any]:
    """User profile + preferences safe to return to the client (no hash/OTP)."""
    return {
        "id": user["id"],
        "name": user["name"],
        "is_verified": bool(user["is_verified"]),
        "language": user["language"],
        "area_unit": user["area_unit"],
        "money_format": user["money_format"],
        "default_preset": user["default_preset"],
        "sound_enabled": bool(user["sound_enabled"]),
        "music_enabled": bool(user["music_enabled"]),
        "units": user["units"],
        "animated_background": bool(user["animated_background"]),
        "created_at": user["created_at"],
    }


# ---------------------------------------------------------------------------
# Input sanitising helpers
# ---------------------------------------------------------------------------
def clean_text(raw: Any, limit: int) -> str:
    """Collapse whitespace, drop control characters and cap the length.

    Stored text is still HTML-escaped at render time; this only guarantees
    clean, bounded values in the database.
    """
    if raw is None:
        return ""
    text = _CONTROL_RE.sub("", " ".join(str(raw).split()))
    return text[:limit].strip()


def clean_username(raw: Any) -> str:
    return clean_text(raw, 200)


def _page_params(
    limit: int = Query(DEFAULT_PAGE_LIMIT, ge=1, le=MAX_PAGE_LIMIT),
    offset: int = Query(0, ge=0, le=1_000_000),
) -> tuple[int, int]:
    return limit, offset


def clean_preferences(raw: dict[str, Any]) -> dict[str, Any]:
    """Validate preference fields and convert them to their SQLite values."""
    clean: dict[str, Any] = {}
    for key, value in raw.items():
        if value is None:
            continue
        if key == "language":
            if value not in SUPPORTED_LANGUAGES:
                raise HTTPException(status_code=400, detail="Unsupported language.")
            clean[key] = value
        elif key == "area_unit":
            if value not in AREA_UNITS:
                raise HTTPException(status_code=400, detail="Area unit must be ha, acre or bigha.")
            clean[key] = value
        elif key == "money_format":
            if value not in MONEY_FORMATS:
                raise HTTPException(status_code=400, detail="Money format must be lakh or full.")
            clean[key] = value
        elif key == "units":
            if value not in UNIT_SYSTEMS:
                raise HTTPException(status_code=400, detail="Units must be metric or imperial.")
            clean[key] = value
        elif key == "default_preset":
            text = clean_text(value, 81)
            if not text or len(text) > 80:
                raise HTTPException(status_code=400, detail="Invalid default preset.")
            clean[key] = text
        elif key in BOOL_PREFERENCES:
            clean[key] = 1 if value else 0
    return clean


# ---------------------------------------------------------------------------
# Session / cookie / CSRF helpers
# ---------------------------------------------------------------------------
def _client_ip(request: Request) -> str:
    return client_ip(request)


def _cookie_secure(request: Request) -> bool:
    """Whether auth cookies carry the Secure attribute.

    An explicit ``CROPWISE_COOKIE_SECURE=1/0`` always wins (the local test
    suite and plain-HTTP development opt out with ``0``). Otherwise production
    (``DEBUG`` unset/False) is Secure by default even when a TLS-terminating
    proxy forgets ``X-Forwarded-Proto``; debug mode only marks cookies Secure
    on HTTPS / ``X-Forwarded-Proto: https``.
    """
    override = (os.getenv("CROPWISE_COOKIE_SECURE") or "").strip().lower()
    if override in ("1", "true", "yes", "on"):
        return True
    if override in ("0", "false", "no", "off"):
        return False
    if not DEBUG:
        return True
    if request.url.scheme == "https":
        return True
    proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    return proto == "https"


def _set_auth_cookies(
    response: Response,
    request: Request,
    user: dict[str, Any],
    refresh_token: str,
    csrf_token: str,
    session_id: int,
) -> None:
    secure = _cookie_secure(request)
    access = create_access_token(user["id"], user["name"], session_id)
    response.set_cookie(
        ACCESS_COOKIE, access,
        max_age=token_expire_minutes() * 60,
        httponly=True, samesite="lax", secure=secure, path="/",
    )
    response.set_cookie(
        REFRESH_COOKIE, refresh_token,
        max_age=refresh_expire_days() * 86400,
        httponly=True, samesite="lax", secure=secure, path=REFRESH_COOKIE_PATH,
    )
    # Double-submit CSRF cookie: readable by same-origin JS, never auth by itself.
    response.set_cookie(
        CSRF_COOKIE, csrf_token,
        max_age=refresh_expire_days() * 86400,
        httponly=False, samesite="lax", secure=secure, path="/",
    )


def _clear_auth_cookies(response: Response, request: Request) -> None:
    secure = _cookie_secure(request)
    response.delete_cookie(ACCESS_COOKIE, path="/", httponly=True, samesite="lax", secure=secure)
    response.delete_cookie(REFRESH_COOKIE, path=REFRESH_COOKIE_PATH, httponly=True, samesite="lax", secure=secure)
    response.delete_cookie(CSRF_COOKIE, path="/", httponly=False, samesite="lax", secure=secure)


def _cleared_auth_error(request: Request, detail: str, status_code: int = 401) -> JSONResponse:
    """401 response that also clears stale auth cookies."""
    resp = JSONResponse(status_code=status_code, content={"detail": detail})
    _clear_auth_cookies(resp, request)
    return resp


def _start_session(request: Request, response: Response, user: dict[str, Any]) -> dict[str, Any]:
    refresh_token = new_refresh_token()
    csrf_token = new_csrf_token()
    expires_at = session_expiry().isoformat(timespec="seconds")
    session = create_session(
        user["id"],
        hash_token(refresh_token),
        csrf_token,
        expires_at,
        ip=_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    _set_auth_cookies(response, request, user, refresh_token, csrf_token, session["id"])
    return session


def _csrf_matches(a: str, b: str) -> bool:
    if not a or not b:
        return False
    return hmac.compare_digest(a, b)


def _require_csrf(request: Request, session: dict[str, Any] | None = None) -> None:
    """Double-submit CSRF check: header == cookie, and == session token if known."""
    cookie_token = request.cookies.get(CSRF_COOKIE) or ""
    header_token = request.headers.get(CSRF_HEADER) or ""
    if not _csrf_matches(cookie_token, header_token):
        log_security("csrf_failed", request, reason="double_submit_mismatch")
        raise HTTPException(status_code=403, detail=CSRF_ERROR_DETAIL)
    if session is not None:
        stored = session.get("csrf_token") or ""
        if not _csrf_matches(stored, header_token):
            log_security(
                "csrf_failed", request, reason="session_mismatch",
                user_id=session.get("user_id"),
            )
            raise HTTPException(status_code=403, detail=CSRF_ERROR_DETAIL)


def _access_token_from_request(request: Request) -> tuple[str | None, str | None]:
    """Return ``(token, source)``. An explicit Authorization header wins over cookies."""
    auth = request.headers.get("authorization")
    if auth is not None:
        scheme, _, value = auth.partition(" ")
        if scheme.lower() == "bearer" and value.strip():
            return value.strip(), "bearer"
        return None, "bearer"
    cookie = request.cookies.get(ACCESS_COOKIE)
    if cookie:
        return cookie, "cookie"
    return None, None


def _session_from_access(token: str) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Validate an access JWT against the server-side session row."""
    payload = decode_access_token(token)
    if not payload:
        return None, None
    try:
        session_id = int(payload["sid"])
        user_id = int(payload["sub"])
    except (KeyError, TypeError, ValueError):
        return None, None
    session = get_session(session_id)
    if session is None or session.get("revoked_at") or int(session["user_id"]) != user_id:
        return None, None
    expires = parse_timestamp(session.get("expires_at"))
    if expires is None or expires <= datetime.now(timezone.utc):
        return None, None
    user = get_user_by_id(user_id)
    if user is None:
        return None, None
    return session, user


def _bearer_challenge(detail: str) -> HTTPException:
    return HTTPException(
        status_code=401, detail=detail, headers={"WWW-Authenticate": "Bearer"}
    )


def get_current_user(request: Request) -> dict[str, Any]:
    """Resolve the session (Bearer header or HttpOnly cookie) or fail with 401.

    Cookie-authenticated writes (POST/PUT/PATCH/DELETE) additionally require a
    valid CSRF double-submit token; Bearer clients are not vulnerable to CSRF
    because browsers never attach that header automatically.
    """
    token, source = _access_token_from_request(request)
    if token is None:
        raise _bearer_challenge("Not authenticated.")
    session, user = _session_from_access(token)
    if session is None or user is None:
        raise _bearer_challenge("Invalid or expired token.")
    if source == "cookie" and request.method.upper() in UNSAFE_METHODS:
        _require_csrf(request, session)
    return user


def get_optional_user(request: Request) -> dict[str, Any] | None:
    """Like ``get_current_user`` but returns None for guests / invalid tokens."""
    token, source = _access_token_from_request(request)
    if token is None:
        return None
    session, user = _session_from_access(token)
    if session is None or user is None:
        return None
    if source == "cookie" and request.method.upper() in UNSAFE_METHODS:
        _require_csrf(request, session)
    return user


@lru_cache(maxsize=1)
def _dummy_hash() -> str:
    """A valid bcrypt hash used to equalise timing for unknown usernames."""
    return hash_password("timing-equaliser-not-a-real-password-1")


# ---------------------------------------------------------------------------
# Auth endpoints
# ---------------------------------------------------------------------------
@app.post("/api/auth/register")
@limiter.limit("5/minute")
def register(request: Request, response: Response, payload: RegisterInput) -> dict:
    name = clean_username(payload.name)
    password = payload.password or ""

    if len(name) < 2 or len(name) > 40:
        raise HTTPException(status_code=400, detail="Name must be between 2 and 40 characters.")
    if "<" in name or ">" in name:
        raise HTTPException(status_code=400, detail="Name contains characters that are not allowed.")
    password_error = password_policy_error(password)
    if password_error:
        raise HTTPException(status_code=400, detail=password_error)

    if get_user_by_name(name) is not None:
        raise HTTPException(status_code=400, detail=NAME_TAKEN_DETAIL)

    prefs = clean_preferences(
        payload.model_dump(include=set(payload.model_fields_set) - {"name", "password"})
    )
    try:
        user = create_user(name, None, hash_password(password), prefs)
    except sqlite3.IntegrityError as exc:
        # Lost a race against a concurrent registration.
        raise HTTPException(status_code=400, detail=NAME_TAKEN_DB_DETAIL) from exc

    _start_session(request, response, user)
    log_security("register", request, user_id=user["id"])
    return {"user": public_user(user)}


@app.post("/api/auth/login")
@limiter.limit("5/minute")
def login(request: Request, response: Response, payload: LoginInput) -> dict:
    identifier = clean_text(payload.identifier or payload.name or "", 80)
    password = payload.password or ""
    if not identifier or not password:
        raise HTTPException(status_code=400, detail="Enter your name and password.")

    user = get_user_by_name(identifier)
    if user is None:
        # Equalise timing with a real bcrypt verification.
        verify_password(password, _dummy_hash())
        log_security("login_failed", request, reason="unknown_user")
        raise HTTPException(status_code=401, detail=LOGIN_FAILED_DETAIL)

    remaining = lock_remaining_seconds(user)
    if remaining > 0:
        log_security("login_blocked_locked", request, user_id=user["id"], retry_after=remaining)
        minutes = max(1, math.ceil(remaining / 60))
        raise HTTPException(
            status_code=429,
            detail=f"Too many failed sign-in attempts. Please try again in {minutes} minute(s).",
            headers={"Retry-After": str(remaining)},
        )

    if not verify_password(password, user["password_hash"]):
        info = register_failed_login(user["id"])
        log_security(
            "login_failed", request, user_id=user["id"],
            attempts=info["attempts"], locked=info["newly_locked"],
        )
        if info["newly_locked"]:
            log_security("account_locked", request, user_id=user["id"], minutes=LOCKOUT_MINUTES)
            raise HTTPException(
                status_code=429,
                detail=(
                    "Too many failed sign-in attempts. This account is locked for "
                    f"{LOCKOUT_MINUTES} minutes."
                ),
                headers={"Retry-After": str(LOCKOUT_MINUTES * 60)},
            )
        raise HTTPException(status_code=401, detail=LOGIN_FAILED_DETAIL)

    if user.get("locked_until") or user.get("failed_login_attempts"):
        reset_login_failures(user["id"])

    _start_session(request, response, user)
    log_security("login_success", request, user_id=user["id"])
    return {"user": public_user(user)}


@app.post("/api/auth/refresh", response_model=None)
@limiter.limit("60/minute")
def refresh_session(request: Request, response: Response) -> dict | JSONResponse:
    """Rotate the refresh token and issue a fresh access cookie."""
    _require_csrf(request)  # double-submit; refined against the session below
    raw = request.cookies.get(REFRESH_COOKIE) or ""
    if not raw:
        return _cleared_auth_error(request, SESSION_EXPIRED_DETAIL)
    token_hash = hash_token(raw)
    session = get_session_by_refresh_hash(token_hash)
    if session is None:
        reused = get_session_by_prev_refresh_hash(token_hash)
        if reused is not None and not reused.get("revoked_at"):
            # A rotated token was presented again: likely theft. Kill the family.
            revoke_session(reused["id"])
            log_security(
                "refresh_reuse_detected", request,
                user_id=reused["user_id"], session_id=reused["id"],
            )
        else:
            log_security("refresh_rejected", request, reason="unknown_token")
        return _cleared_auth_error(request, SESSION_EXPIRED_DETAIL)

    now = datetime.now(timezone.utc)
    expires = parse_timestamp(session.get("expires_at"))
    if session.get("revoked_at") or expires is None or expires <= now:
        # Revoked / expired sessions are rejected before the session-bound
        # CSRF comparison so a stale token always reports "signed out" (401).
        if not session.get("revoked_at"):
            revoke_session(session["id"])
        log_security("refresh_rejected", request, reason="expired_or_revoked", user_id=session["user_id"])
        return _cleared_auth_error(request, SESSION_EXPIRED_DETAIL)

    _require_csrf(request, session)

    user = get_user_by_id(session["user_id"])
    if user is None:
        revoke_session(session["id"])
        return _cleared_auth_error(request, SESSION_EXPIRED_DETAIL)

    new_refresh = new_refresh_token()
    new_csrf = new_csrf_token()
    new_expires = session_expiry().isoformat(timespec="seconds")
    if not rotate_session(session["id"], hash_token(new_refresh), new_csrf, new_expires):
        return _cleared_auth_error(request, SESSION_EXPIRED_DETAIL)

    _set_auth_cookies(response, request, user, new_refresh, new_csrf, session["id"])
    log_security("token_refreshed", request, user_id=user["id"])
    return {"user": public_user(user)}


@app.post("/api/auth/logout")
@limiter.limit("60/minute")
def logout(request: Request, response: Response) -> dict:
    """Revoke the current session server-side and clear the auth cookies."""
    _require_csrf(request)
    revoked = False
    raw = request.cookies.get(REFRESH_COOKIE) or ""
    session: dict[str, Any] | None = None
    if raw:
        session = get_session_by_refresh_hash(hash_token(raw))
    if session is None:
        token, source = _access_token_from_request(request)
        if source == "cookie" and token:
            session, _user = _session_from_access(token)
    if session is not None:
        _require_csrf(request, session)
        revoked = revoke_session(session["id"])
    _clear_auth_cookies(response, request)
    log_security("logout", request, revoked=revoked, user_id=session["user_id"] if session else None)
    return {"ok": True, "revoked": bool(revoked)}


@app.post("/api/auth/logout-all")
@limiter.limit("30/minute")
def logout_all(request: Request, response: Response, user: dict = Depends(get_current_user)) -> dict:
    """Revoke every session of the signed-in account ("log out all devices")."""
    revoked = revoke_all_sessions(user["id"])
    _clear_auth_cookies(response, request)
    log_security("logout_all", request, user_id=user["id"], revoked=revoked)
    return {"ok": True, "revoked": revoked}


@app.get("/api/auth/me")
def me(
    request: Request,
    response: Response,
    user: dict = Depends(get_current_user),
) -> dict:
    # If the short-lived access cookie is valid but the JS-readable CSRF cookie
    # went missing (partial cookie cleanup, legacy browser state), re-issue the
    # session's own CSRF token so double-submit writes keep working. The token
    # is bound to the server-side session, never invented client-side.
    if request.cookies.get(ACCESS_COOKIE):
        session, _session_user = _session_from_access(request.cookies.get(ACCESS_COOKIE) or "")
        if session is not None and not _csrf_matches(
            request.cookies.get(CSRF_COOKIE) or "", session.get("csrf_token") or ""
        ):
            response.set_cookie(
                CSRF_COOKIE, session["csrf_token"],
                max_age=refresh_expire_days() * 86400,
                httponly=False, samesite="lax", secure=_cookie_secure(request), path="/",
            )
    return {"user": public_user(user)}


@app.put("/api/user/preferences")
def put_preferences(payload: PreferencesInput, user: dict = Depends(get_current_user)) -> dict:
    provided = payload.model_dump(include=set(payload.model_fields_set))
    clean = clean_preferences(provided)
    updated = update_preferences(user["id"], clean)
    if updated is None:
        raise HTTPException(status_code=404, detail="User not found.")
    return {"user": public_user(updated)}


# ---------------------------------------------------------------------------
# Saved farms (paginated, owner-scoped)
# ---------------------------------------------------------------------------
@app.post("/api/user/farms", status_code=201)
def save_farm(payload: FarmInput, user: dict = Depends(get_current_user)) -> dict:
    name = clean_text(payload.name, 80) or "My farm"
    farm = add_farm(
        user["id"],
        {
            "name": name,
            "n": payload.N,
            "p": payload.P,
            "k": payload.K,
            "ph": payload.ph,
            "temperature": payload.temperature,
            "humidity": payload.humidity,
            "rainfall": payload.rainfall,
            "previous_crop": clean_text(payload.previous_crop, 60) or None,
            "irrigation_mm": payload.irrigation_mm,
        },
    )
    return {"farm": farm}


@app.get("/api/user/farms")
def get_farms(
    user: dict = Depends(get_current_user),
    page: tuple[int, int] = Depends(_page_params),
) -> dict:
    limit, offset = page
    farms = list_farms(user["id"], limit=limit, offset=offset)
    return {
        "count": len(farms),
        "total": count_farms(user["id"]),
        "limit": limit,
        "offset": offset,
        "farms": farms,
    }


@app.delete("/api/user/farms/{farm_id}")
def remove_farm(farm_id: int, request: Request, user: dict = Depends(get_current_user)) -> dict:
    if not delete_farm(user["id"], farm_id):
        raise HTTPException(status_code=404, detail="Farm not found.")
    log_security("farm_deleted", request, user_id=user["id"], farm_id=farm_id)
    return {"deleted": True, "id": farm_id}


# ---------------------------------------------------------------------------
# Animal farm planner: recommendations and saved animal farms (auth required)
# ---------------------------------------------------------------------------
def _resolve_custom_animal(animal_type: str, user: dict[str, Any]) -> dict[str, Any] | None:
    """Return the caller's custom-animal row for ``custom:<id>``, or None.

    Built-in animal types return None. A numeric custom id that does not exist
    or belongs to another account raises 404 so ownership is never leaked.
    """
    custom_id = parse_custom_animal_type(animal_type)
    if custom_id is None:
        return None
    record = get_custom_animal(user["id"], custom_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Custom animal not found.")
    return record


def _custom_animal_inputs(payload: AnimalInput | AnimalFarmInput, defaults: dict[str, Any]) -> dict[str, Any]:
    """Use the custom animal's derived defaults for fields the caller omitted."""
    provided = payload.model_fields_set
    return {
        "herd_size": payload.herd_size if "herd_size" in provided else defaults["herd_size"],
        "shed_area_sqft": payload.shed_area_sqft if "shed_area_sqft" in provided else defaults["shed_area_sqft"],
        "feed_cost_per_day": payload.feed_cost_per_day if "feed_cost_per_day" in provided else defaults["feed_cost_per_day"],
        "water_liters": payload.water_liters if "water_liters" in provided else defaults["water_liters"],
        "temperature_c": payload.temperature_c if "temperature_c" in provided else defaults["temperature_c"],
    }


@app.post("/api/animal-recommend")
@limiter.limit("240/minute")
def animal_recommend(
    request: Request, payload: AnimalInput, user: dict = Depends(get_current_user)
) -> dict:
    """Yield, daily feed ration, vaccination timeline and net profit."""
    custom = _resolve_custom_animal(payload.animal_type, user)
    if custom is not None:
        inputs = _custom_animal_inputs(payload, custom_animal_defaults(custom))
        return recommend_custom_animal(custom, **inputs)
    try:
        return recommend_animals(
            animal_type=payload.animal_type,
            herd_size=payload.herd_size,
            shed_area_sqft=payload.shed_area_sqft,
            feed_cost_per_day=payload.feed_cost_per_day,
            water_liters=payload.water_liters,
            temperature_c=payload.temperature_c,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/animal-farms", status_code=201)
def save_animal_farm(payload: AnimalFarmInput, user: dict = Depends(get_current_user)) -> dict:
    custom = _resolve_custom_animal(payload.animal_type, user)
    profit = payload.monthly_profit_est
    if custom is not None:
        inputs = _custom_animal_inputs(payload, custom_animal_defaults(custom))
        animal = f"custom:{custom['id']}"
        if profit is None or not math.isfinite(profit):
            rec = recommend_custom_animal(custom, **inputs)
            profit = rec["monthly_profit_est"]
    else:
        animal = normalize_animal_type(payload.animal_type)
        if animal is None:
            raise HTTPException(status_code=400, detail=ANIMAL_TYPE_ERROR)
        inputs = {
            "herd_size": payload.herd_size,
            "shed_area_sqft": payload.shed_area_sqft,
            "feed_cost_per_day": payload.feed_cost_per_day,
            "water_liters": payload.water_liters,
            "temperature_c": payload.temperature_c,
        }
        if profit is None or not math.isfinite(profit):
            rec = recommend_animals(animal_type=animal, **inputs)
            profit = rec["monthly_profit_est"]

    name = clean_text(payload.farm_name, 80) or "My animal farm"
    farm = add_animal_farm(
        user["id"],
        {
            "farm_name": name,
            "animal_type": animal,
            "herd_size": inputs["herd_size"],
            "shed_area_sqft": inputs["shed_area_sqft"],
            "feed_cost_per_day": inputs["feed_cost_per_day"],
            "monthly_profit_est": float(profit),
            "water_liters": inputs["water_liters"],
            "temperature_c": inputs["temperature_c"],
        },
    )
    return {"farm": farm}


@app.get("/api/animal-farms")
def get_animal_farms(
    user: dict = Depends(get_current_user),
    page: tuple[int, int] = Depends(_page_params),
) -> dict:
    limit, offset = page
    farms = list_animal_farms(user["id"], limit=limit, offset=offset)
    return {
        "count": len(farms),
        "total": count_animal_farms(user["id"]),
        "limit": limit,
        "offset": offset,
        "farms": farms,
    }


@app.delete("/api/animal-farms/{farm_id}")
def remove_animal_farm(farm_id: int, request: Request, user: dict = Depends(get_current_user)) -> dict:
    if not delete_animal_farm(user["id"], farm_id):
        raise HTTPException(status_code=404, detail="Animal farm not found.")
    log_security("animal_farm_deleted", request, user_id=user["id"], farm_id=farm_id)
    return {"deleted": True, "id": farm_id}


# ---------------------------------------------------------------------------
# Round 11: custom crops and custom animals (auth required, owner-scoped)
# ---------------------------------------------------------------------------
BUILTIN_CROP_NAMES = {name.lower() for name in CROP_PROFILES}
CUSTOM_CROP_DUPLICATE = "You already have a custom crop with this name."
CUSTOM_ANIMAL_DUPLICATE = "You already have a custom animal with this name."


def _clean_custom_name(raw: str, label: str, limit: int = 40) -> str:
    name = clean_text(raw, limit + 1)
    if not name:
        raise HTTPException(status_code=400, detail=f"{label} name is required.")
    if len(name) > limit:
        raise HTTPException(status_code=400, detail=f"{label} name must be {limit} characters or fewer.")
    return name


@app.post("/api/custom-crops", status_code=201)
def create_custom_crop(payload: CustomCropInput, user: dict = Depends(get_current_user)) -> dict:
    """Save a user-defined crop so it appears in the Previous crop picker."""
    name = _clean_custom_name(payload.name, "Crop")
    category = clean_text(payload.category, 31).lower()
    if not category:
        raise HTTPException(status_code=400, detail="Category is required.")
    if len(category) > 30:
        raise HTTPException(status_code=400, detail="Category must be 30 characters or fewer.")
    if name.lower() in BUILTIN_CROP_NAMES:
        raise HTTPException(
            status_code=400, detail="This name matches a built-in crop. Choose a different name."
        )
    if payload.ideal_ph_min > payload.ideal_ph_max:
        raise HTTPException(
            status_code=400, detail="Minimum pH must be less than or equal to maximum pH."
        )
    if name.lower() in custom_crop_names(user["id"]):
        raise HTTPException(status_code=400, detail=CUSTOM_CROP_DUPLICATE)
    try:
        crop = add_custom_crop(
            user["id"],
            {
                "name": name,
                "category": category,
                "water_need": payload.water_need,
                "duration_days": payload.duration_days,
                "ideal_ph_min": payload.ideal_ph_min,
                "ideal_ph_max": payload.ideal_ph_max,
                "est_profit_per_ha": payload.est_profit_per_ha,
            },
        )
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=400, detail=CUSTOM_CROP_DUPLICATE) from exc
    return {"crop": crop}


@app.get("/api/custom-crops")
def get_custom_crops(
    user: dict = Depends(get_current_user),
    page: tuple[int, int] = Depends(_page_params),
) -> dict:
    limit, offset = page
    crops = list_custom_crops(user["id"], limit=limit, offset=offset)
    return {
        "count": len(crops),
        "total": count_custom_crops(user["id"]),
        "limit": limit,
        "offset": offset,
        "crops": crops,
    }


@app.delete("/api/custom-crops/{crop_id}")
def remove_custom_crop(crop_id: int, request: Request, user: dict = Depends(get_current_user)) -> dict:
    if not delete_custom_crop(user["id"], crop_id):
        raise HTTPException(status_code=404, detail="Custom crop not found.")
    log_security("custom_crop_deleted", request, user_id=user["id"], crop_id=crop_id)
    return {"deleted": True, "id": crop_id}


@app.post("/api/custom-animals", status_code=201)
def create_custom_animal(payload: CustomAnimalInput, user: dict = Depends(get_current_user)) -> dict:
    """Save a user-defined animal so it appears in the Animal Type picker."""
    name = _clean_custom_name(payload.name, "Animal")
    category = clean_text(payload.category, 31)
    if not category:
        raise HTTPException(status_code=400, detail="Category is required.")
    if len(category) > 30:
        raise HTTPException(status_code=400, detail="Category must be 30 characters or fewer.")
    if normalize_animal_type(name) is not None:
        raise HTTPException(
            status_code=400, detail="This name matches a built-in animal type. Choose a different name."
        )
    if name.lower() in custom_animal_names(user["id"]):
        raise HTTPException(status_code=400, detail=CUSTOM_ANIMAL_DUPLICATE)
    try:
        animal = add_custom_animal(
            user["id"],
            {
                "name": name,
                "category": category,
                "daily_feed_cost": payload.daily_feed_cost,
                "daily_water_l": payload.daily_water_l,
                "shed_area_per_unit_sqft": payload.shed_area_per_unit_sqft,
                "est_monthly_profit_per_unit": payload.est_monthly_profit_per_unit,
            },
        )
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=400, detail=CUSTOM_ANIMAL_DUPLICATE) from exc
    return {"animal": animal}


@app.get("/api/custom-animals")
def get_custom_animals(
    user: dict = Depends(get_current_user),
    page: tuple[int, int] = Depends(_page_params),
) -> dict:
    limit, offset = page
    animals = list_custom_animals(user["id"], limit=limit, offset=offset)
    return {
        "count": len(animals),
        "total": count_custom_animals(user["id"]),
        "limit": limit,
        "offset": offset,
        "animals": animals,
    }


@app.delete("/api/custom-animals/{animal_id}")
def remove_custom_animal(animal_id: int, request: Request, user: dict = Depends(get_current_user)) -> dict:
    if not delete_custom_animal(user["id"], animal_id):
        raise HTTPException(status_code=404, detail="Custom animal not found.")
    log_security("custom_animal_deleted", request, user_id=user["id"], animal_id=animal_id)
    return {"deleted": True, "id": animal_id}


# ---------------------------------------------------------------------------
# Round 12: whole-farm economics summary + three-season crop rotation planner
# ---------------------------------------------------------------------------
class EconomicsInput(StrictModel):
    """Soil readings + crop / area / currency choices for the economics card.

    Authentication is optional: guests get the same real-time arithmetic on
    the values they send; signing in additionally unlocks their custom
    livestock in the combined P&L.
    """

    N: float = Field(90, ge=0, le=300, description="Nitrogen, kg/ha")
    P: float = Field(42, ge=0, le=300, description="Phosphorus, kg/ha")
    K: float = Field(43, ge=0, le=400, description="Potassium, kg/ha")
    temperature: float = Field(26.0, ge=-20, le=60, description="Mean temperature, °C")
    humidity: float = Field(72.0, ge=0, le=100, description="Relative humidity, %")
    ph: float = Field(6.5, ge=0, le=14, description="Soil pH")
    rainfall: float = Field(120.0, ge=0, le=3000, description="Seasonal rainfall, mm")
    irrigation_mm: float = Field(0.0, ge=0, le=2000, description="Planned irrigation, mm")
    previous_crop: str | None = Field(None, max_length=60)
    market_pressure: float = Field(0.0, ge=-1.0, le=1.0)

    crop: str | None = Field(None, max_length=60, description="Selected crop; defaults to the best fit")
    area_unit: Literal["ha", "acre", "bigha"] = "ha"
    plot_size: float = Field(1.0, gt=0, le=100_000, description="Plot size in area_unit")
    money_format: Literal["lakh", "full"] = "lakh"
    include_animal: bool = Field(False, description="Fold the livestock enterprise into the combined P&L")
    animal: AnimalInput | None = None


class RotationInput(StrictModel):
    """Previous crop + current soil readings for the 3-season rotation plan."""

    previous_crop: str | None = Field(None, max_length=60)
    N: float = Field(90, ge=0, le=300, description="Nitrogen, kg/ha")
    P: float = Field(42, ge=0, le=300, description="Phosphorus, kg/ha")
    K: float = Field(43, ge=0, le=400, description="Potassium, kg/ha")
    ph: float = Field(6.5, ge=0, le=14, description="Soil pH")
    rainfall: float = Field(120.0, ge=0, le=3000, description="Seasonal rainfall, mm")
    irrigation_mm: float = Field(0.0, ge=0, le=2000, description="Planned irrigation, mm")


def _economics_animal_plan(animal: AnimalInput, user: dict[str, Any] | None) -> dict[str, Any]:
    """Run the livestock planner for the economics summary (custom needs owner auth)."""
    if parse_custom_animal_type(animal.animal_type) is not None:
        if user is None:
            raise HTTPException(status_code=404, detail="Custom animal not found.")
        custom = _resolve_custom_animal(animal.animal_type, user)
        assert custom is not None  # parse_custom_animal_type matched, so _resolve found it
        inputs = _custom_animal_inputs(animal, custom_animal_defaults(custom))
        return recommend_custom_animal(custom, **inputs)
    try:
        return recommend_animals(
            animal_type=animal.animal_type,
            herd_size=animal.herd_size,
            shed_area_sqft=animal.shed_area_sqft,
            feed_cost_per_day=animal.feed_cost_per_day,
            water_liters=animal.water_liters,
            temperature_c=animal.temperature_c,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/economics/summary")
@limiter.limit("240/minute")
def economics_summary(
    request: Request,
    response: Response,
    payload: EconomicsInput,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> dict:
    """Whole-farm P&L (crop + livestock + synergy) scaled to plot, area unit and currency."""
    # Custom livestock plans depend on the owner's records, so they are keyed
    # per user; everything else is a pure function of the payload.
    owner_key = int(user["id"]) if (user is not None and payload.include_animal) else 0
    key = ("economics", payload.model_dump_json(), owner_key)
    cached = economics_cache.get(key)
    if cached is not None:
        response.headers["X-Cache"] = "HIT"
        cached["authenticated"] = user is not None
        return cached
    response.headers["X-Cache"] = "MISS"

    animal_plan: dict[str, Any] | None = None
    if payload.include_animal:
        animal = payload.animal if payload.animal is not None else AnimalInput()
        animal_plan = _economics_animal_plan(animal, user)
    soil = {
        "N": payload.N,
        "P": payload.P,
        "K": payload.K,
        "temperature": payload.temperature,
        "humidity": payload.humidity,
        "ph": payload.ph,
        "rainfall": payload.rainfall,
    }
    try:
        summary = build_economics_summary(
            soil=soil,
            crop=payload.crop,
            irrigation_mm=payload.irrigation_mm,
            previous_crop=payload.previous_crop,
            market_pressure=payload.market_pressure,
            area_unit=payload.area_unit,
            plot_size=payload.plot_size,
            money_format=payload.money_format,
            animal_plan=animal_plan,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    economics_cache.set(key, summary)
    result = dict(summary)
    result["authenticated"] = user is not None
    return result


@app.post("/api/rotation/plan")
@limiter.limit("240/minute")
def rotation_plan(request: Request, payload: RotationInput) -> dict:
    """Three-season Kharif → Rabi → Zaid rotation with soil benefits and apply targets."""
    return build_rotation_plan(
        previous_crop=payload.previous_crop,
        N=payload.N,
        P=payload.P,
        K=payload.K,
        ph=payload.ph,
        rainfall=payload.rainfall,
        irrigation_mm=payload.irrigation_mm,
    )


if WEB_DIR.exists():
    app.mount("/", StaticFiles(directory=str(WEB_DIR), html=True), name="web")
