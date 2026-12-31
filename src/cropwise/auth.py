"""Password hashing, password policy and token helpers for TerraHerd.

Security model (round 13):
- Passwords are hashed with bcrypt at cost 12 via passlib.
- Access tokens are short-lived HS256 JWTs (default 30 minutes) carrying the
  user id (``sub``), name and the server-side session id (``sid``). They are
  delivered in an HttpOnly cookie (never in a JSON body).
- Refresh tokens are opaque random strings. Only their SHA-256 hash is stored
  in the ``sessions`` table; every refresh rotates the token and revokes the
  previous one.
- ``SECRET_KEY`` must come from the environment / ``.env`` and be at least 32
  characters long. There is no development fallback: token operations fail
  loudly when the key is missing or weak.
"""

from __future__ import annotations

import hashlib
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from passlib.context import CryptContext

JWT_ALGORITHM = "HS256"
TOKEN_TYPE_ACCESS = "access"

DEFAULT_TOKEN_EXPIRE_MINUTES = 30
MIN_TOKEN_EXPIRE_MINUTES = 5
MAX_TOKEN_EXPIRE_MINUTES = 120
DEFAULT_REFRESH_EXPIRE_DAYS = 30
MIN_SECRET_LENGTH = 32

# Obvious placeholders that must never be accepted as a signing key.
_INSECURE_SECRET_MARKERS = (
    "change-me", "changeme", "change_me", "dev-secret", "secret-change",
    "replace-me", "your-secret", "cropwise-dev", "example",
)

# bcrypt cost 12 (>= 12 required).
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto", bcrypt__rounds=12)

PASSWORD_MIN_LENGTH = 8
PASSWORD_MAX_LENGTH = 72

# Passwords that satisfy the letter + number rule but are still trivially
# guessable. Compared case-insensitively.
COMMON_WEAK_PASSWORDS = frozenset({
    "password1", "password12", "password123", "password1234", "passw0rd",
    "passw0rd1", "p@ssw0rd", "p@ssword1", "12345678", "123456789",
    "1234567890", "87654321", "11111111", "00000000", "qwerty123",
    "qwerty1234", "qwertyuiop", "abc12345", "abcd1234", "a1b2c3d4",
    "letmein1", "letmein123", "welcome1", "welcome123", "admin123",
    "admin1234", "iloveyou1", "sunshine1", "football1", "baseball1",
    "monkey123", "dragon123", "master123", "test1234", "changeme1",
    "farm1234", "crop1234", "terraherd", "cropwise1", "cropwise123",
})


class WeakSecretError(RuntimeError):
    """Raised when SECRET_KEY is missing, too short or an obvious placeholder."""


def secret_key() -> str:
    """Return the JWT signing key, or raise if it is missing or weak."""
    value = (os.getenv("SECRET_KEY") or "").strip()
    lowered = value.lower()
    if (
        len(value) < MIN_SECRET_LENGTH
        or len(set(value)) < 8
        or any(marker in lowered for marker in _INSECURE_SECRET_MARKERS)
    ):
        raise WeakSecretError(
            "SECRET_KEY is missing or too weak. Set a random value of at least "
            f"{MIN_SECRET_LENGTH} characters in .env (see .env.example)."
        )
    return value


def _env_int(name: str, default: int, minimum: int, maximum: int) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default
    return max(minimum, min(maximum, value))


def token_expire_minutes() -> int:
    """Access-token lifetime in minutes, clamped to 5..120 (default 30)."""
    return _env_int(
        "ACCESS_TOKEN_EXPIRE_MINUTES",
        DEFAULT_TOKEN_EXPIRE_MINUTES,
        MIN_TOKEN_EXPIRE_MINUTES,
        MAX_TOKEN_EXPIRE_MINUTES,
    )


def refresh_expire_days() -> int:
    """Refresh-token / session lifetime in days, clamped to 1..90 (default 30)."""
    return _env_int("REFRESH_TOKEN_EXPIRE_DAYS", DEFAULT_REFRESH_EXPIRE_DAYS, 1, 90)


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return pwd_context.verify(password, password_hash)
    except (ValueError, TypeError):
        return False


def password_policy_error(password: str) -> str | None:
    """Return a user-facing policy message, or None when the password is strong.

    Rules: 8..72 characters, at least one letter and one number, at least four
    distinct characters, and not a common weak password.
    """
    if not isinstance(password, str):
        return "Password is required."
    if len(password) < PASSWORD_MIN_LENGTH:
        return f"Password must be at least {PASSWORD_MIN_LENGTH} characters."
    if len(password) > PASSWORD_MAX_LENGTH:
        return f"Password must be {PASSWORD_MAX_LENGTH} characters or fewer."
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        return "Password must include at least one letter and one number."
    if len(set(password)) < 4 or password.lower() in COMMON_WEAK_PASSWORDS:
        return "This password is too easy to guess. Choose a stronger password."
    return None


def new_refresh_token() -> str:
    """Opaque high-entropy refresh token (only its hash is stored server-side)."""
    return secrets.token_urlsafe(48)


def hash_token(token: str) -> str:
    """SHA-256 hex digest used to store / look up refresh tokens."""
    return hashlib.sha256((token or "").encode("utf-8")).hexdigest()


def new_csrf_token() -> str:
    """Per-session CSRF token for the double-submit cookie / header check."""
    return secrets.token_urlsafe(32)


def session_expiry(days: int | None = None) -> datetime:
    return datetime.now(timezone.utc) + timedelta(days=days if days is not None else refresh_expire_days())


def create_access_token(user_id: int, name: str, session_id: int) -> str:
    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "name": name,
        "sid": int(session_id),
        "typ": TOKEN_TYPE_ACCESS,
        "jti": secrets.token_hex(8),
        "iat": now,
        "exp": now + timedelta(minutes=token_expire_minutes()),
    }
    return jwt.encode(payload, secret_key(), algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> dict[str, Any] | None:
    """Decode and validate an access JWT; returns None when invalid/expired."""
    if not token:
        return None
    try:
        payload = jwt.decode(
            token,
            secret_key(),
            algorithms=[JWT_ALGORITHM],
            options={"require": ["exp", "iat", "sub", "sid"]},
        )
    except jwt.PyJWTError:
        return None
    if not isinstance(payload, dict):
        return None
    if payload.get("typ") != TOKEN_TYPE_ACCESS:
        return None
    if not str(payload.get("sub", "")).isdigit():
        return None
    try:
        int(payload.get("sid"))
    except (TypeError, ValueError):
        return None
    return payload
