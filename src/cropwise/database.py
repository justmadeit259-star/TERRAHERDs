"""SQLite persistence for TerraHerd accounts, sessions, preferences and saved farms.

The database lives at ``cropwise.db`` in the repository root (override with
the ``CROPWISE_DB_PATH`` environment variable, handy for tests). Every call
opens a short-lived connection so the module is safe across FastAPI's
threadpool workers.

Round 13 hardening:
- connections enable ``foreign_keys``, WAL journaling, ``synchronous=NORMAL``,
  a 5 s busy timeout and a 64 MB page cache;
- every statement is a static, fully parameterised ``?`` query — no SQL is
  assembled from user input or dynamic column strings;
- refresh-token sessions live in the ``sessions`` table (hash only) with
  indexes for lookup and per-user revocation;
- list queries are paginated with ``limit`` / ``offset`` and have matching
  ``count_*`` helpers.
"""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator
from uuid import uuid4

# Preferences that may be stored per user, with their defaults.
PREFERENCE_DEFAULTS: dict[str, Any] = {
    "language": "en",
    "area_unit": "ha",
    "money_format": "lakh",
    "default_preset": "Horticulture orchard",
    "sound_enabled": 1,
    "music_enabled": 1,
    "units": "metric",
    "animated_background": 1,
}

PREFERENCE_COLUMNS = tuple(PREFERENCE_DEFAULTS)

# Server-side limits for list endpoints and security bookkeeping.
DEFAULT_PAGE_LIMIT = 50
MAX_PAGE_LIMIT = 100
MAX_FAILED_LOGINS = 5
LOCKOUT_MINUTES = 15

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id                     INTEGER PRIMARY KEY AUTOINCREMENT,
    name                   TEXT NOT NULL COLLATE NOCASE UNIQUE,
    email                  TEXT COLLATE NOCASE UNIQUE,
    password_hash          TEXT NOT NULL,
    is_verified            INTEGER NOT NULL DEFAULT 1,
    otp_code               TEXT,
    otp_expires_at         TEXT,
    language               TEXT NOT NULL DEFAULT 'en',
    area_unit              TEXT NOT NULL DEFAULT 'ha',
    money_format           TEXT NOT NULL DEFAULT 'lakh',
    default_preset         TEXT NOT NULL DEFAULT 'Horticulture orchard',
    sound_enabled          INTEGER NOT NULL DEFAULT 1,
    music_enabled          INTEGER NOT NULL DEFAULT 1,
    units                  TEXT NOT NULL DEFAULT 'metric',
    animated_background    INTEGER NOT NULL DEFAULT 1,
    failed_login_attempts  INTEGER NOT NULL DEFAULT 0,
    locked_until           TEXT,
    created_at             TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_farms (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    n             REAL NOT NULL,
    p             REAL NOT NULL,
    k             REAL NOT NULL,
    ph            REAL NOT NULL,
    temperature   REAL NOT NULL,
    humidity      REAL NOT NULL,
    rainfall      REAL NOT NULL,
    previous_crop TEXT,
    irrigation_mm REAL NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saved_farms_user
    ON saved_farms (user_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS saved_animal_farms (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    farm_name          TEXT NOT NULL,
    animal_type        TEXT NOT NULL,
    herd_size          INTEGER NOT NULL,
    shed_area_sqft     REAL NOT NULL,
    feed_cost_per_day  REAL NOT NULL,
    monthly_profit_est REAL NOT NULL,
    water_liters       REAL NOT NULL DEFAULT 0,
    temperature_c      REAL NOT NULL DEFAULT 26,
    created_at         TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saved_animal_farms_user
    ON saved_animal_farms (user_id, created_at DESC, id DESC);

-- Round 11: user-defined crops and animals. Each row belongs to one account;
-- names are unique per account (case-insensitive) so the previous-crop and
-- animal pickers never show duplicates.
CREATE TABLE IF NOT EXISTS custom_crops (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name              TEXT NOT NULL COLLATE NOCASE,
    category          TEXT NOT NULL,
    water_need        REAL NOT NULL,
    duration_days     INTEGER NOT NULL,
    ideal_ph_min      REAL NOT NULL,
    ideal_ph_max      REAL NOT NULL,
    est_profit_per_ha REAL NOT NULL,
    created_at        TEXT NOT NULL,
    UNIQUE (user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_custom_crops_user
    ON custom_crops (user_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS custom_animals (
    id                          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id                     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name                        TEXT NOT NULL COLLATE NOCASE,
    category                    TEXT NOT NULL,
    daily_feed_cost             REAL NOT NULL,
    daily_water_l               REAL NOT NULL,
    shed_area_per_unit_sqft     REAL NOT NULL,
    est_monthly_profit_per_unit REAL NOT NULL,
    created_at                  TEXT NOT NULL,
    UNIQUE (user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_custom_animals_user
    ON custom_animals (user_id, created_at DESC, id DESC);

-- Round 13: refresh-token sessions. Only SHA-256 hashes of refresh tokens are
-- stored. Rotating a token moves the old hash to prev_refresh_hash so reuse of
-- a rotated token can be detected and the session revoked.
CREATE TABLE IF NOT EXISTS sessions (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_hash       TEXT NOT NULL UNIQUE,
    prev_refresh_hash  TEXT,
    csrf_token         TEXT NOT NULL,
    created_at         TEXT NOT NULL,
    rotated_at         TEXT NOT NULL,
    last_used_at       TEXT,
    expires_at         TEXT NOT NULL,
    revoked_at         TEXT,
    ip                 TEXT,
    user_agent         TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_user
    ON sessions (user_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_refresh
    ON sessions (refresh_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_prev_refresh
    ON sessions (prev_refresh_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_expires
    ON sessions (expires_at);

-- Explicit lookup indexes (the UNIQUE constraints already index name/email,
-- these keep intent visible for future PostgreSQL migrations).
CREATE INDEX IF NOT EXISTS idx_users_name ON users (name);
CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);
"""


def database_path() -> Path:
    """Resolve the database path at call time so tests can redirect it."""
    raw = os.getenv("CROPWISE_DB_PATH")
    return Path(raw) if raw else Path(__file__).resolve().parents[2] / "cropwise.db"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def now_iso() -> str:
    """Current UTC timestamp in the canonical stored format."""
    return _now()


def parse_timestamp(value: Any) -> datetime | None:
    """Parse a stored ISO-8601 timestamp into an aware UTC datetime."""
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def connect() -> sqlite3.Connection:
    path = database_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=5.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.execute("PRAGMA cache_size = -64000")
    return conn


@contextmanager
def get_db() -> Iterator[sqlite3.Connection]:
    conn = connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def ping() -> bool:
    """Cheap connectivity probe used by /api/health."""
    try:
        with get_db() as conn:
            row = conn.execute("SELECT 1 AS ok").fetchone()
        return bool(row and row[0] == 1)
    except sqlite3.Error:
        return False


def init_db() -> None:
    """Create the tables and indexes, and migrate older databases in place."""
    with get_db() as conn:
        conn.executescript(SCHEMA)
        columns = {row[1] for row in conn.execute("PRAGMA table_info(users)")}
        added_verified = False
        if "is_verified" not in columns:
            conn.execute("ALTER TABLE users ADD COLUMN is_verified INTEGER NOT NULL DEFAULT 0")
            added_verified = True
        if "otp_code" not in columns:
            conn.execute("ALTER TABLE users ADD COLUMN otp_code TEXT")
        if "otp_expires_at" not in columns:
            conn.execute("ALTER TABLE users ADD COLUMN otp_expires_at TEXT")
        if "failed_login_attempts" not in columns:
            conn.execute(
                "ALTER TABLE users ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0"
            )
        if "locked_until" not in columns:
            conn.execute("ALTER TABLE users ADD COLUMN locked_until TEXT")
        if added_verified:
            # Accounts created before email verification existed never had a
            # code sent to them, so they are grandfathered in as verified.
            conn.execute("UPDATE users SET is_verified = 1")
        # Round 9: accounts are name + password only. Email verification and
        # one-time codes are retired, so every existing row is active, and
        # music is enabled by default on every page load.
        conn.execute(
            "UPDATE users SET is_verified = 1, otp_code = NULL, otp_expires_at = NULL "
            "WHERE is_verified = 0 OR otp_code IS NOT NULL OR otp_expires_at IS NOT NULL"
        )
        conn.execute("UPDATE users SET music_enabled = 1 WHERE music_enabled = 0")
        # Drop sessions that can no longer be refreshed.
        conn.execute("DELETE FROM sessions WHERE expires_at < ?", (_now(),))


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------
def user_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None


def create_user(
    name: str,
    email: str | None,
    password_hash: str,
    preferences: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Insert an active user with defaults overlaid by provided preferences.

    Accounts are name + password only. Older databases created the ``email``
    column as NOT NULL UNIQUE, so when no address is supplied we store a
    private, never-exposed placeholder in that legacy column. Real emails on
    grandfathered rows (for example accounts made before round 9) are kept
    untouched and are never shown in the app.
    """
    values = {**PREFERENCE_DEFAULTS, **(preferences or {})}
    stored_email = (email or "").strip() or f"noemail-{uuid4().hex}@cropwise.local"
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO users ("
            " name, email, password_hash, is_verified,"
            " language, area_unit, money_format, default_preset,"
            " sound_enabled, music_enabled, units, animated_background, created_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                name, stored_email, password_hash, 1,
                values["language"], values["area_unit"], values["money_format"],
                values["default_preset"], values["sound_enabled"], values["music_enabled"],
                values["units"], values["animated_background"], _now(),
            ),
        )
        row = conn.execute("SELECT * FROM users WHERE id = ?", (cur.lastrowid,)).fetchone()
    return dict(row)


def get_user_by_id(user_id: int) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return user_to_dict(row)


def get_user_by_name(name: str) -> dict[str, Any] | None:
    """Case-insensitive lookup using the NOCASE index on ``users.name``."""
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE name = ? COLLATE NOCASE", (name.strip(),)
        ).fetchone()
    return user_to_dict(row)


def get_user_by_email(email: str) -> dict[str, Any] | None:
    """Case-insensitive lookup using the NOCASE index on ``users.email``."""
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE email = ? COLLATE NOCASE", (email.strip(),)
        ).fetchone()
    return user_to_dict(row)


def set_user_otp(user_id: int, otp_code: str, otp_expires_at: str) -> dict[str, Any] | None:
    """Legacy helper (rounds <= 8): replace a pending verification code."""
    with get_db() as conn:
        conn.execute(
            "UPDATE users SET otp_code = ?, otp_expires_at = ? WHERE id = ?",
            (otp_code, otp_expires_at, user_id),
        )
    return get_user_by_id(user_id)


def mark_user_verified(user_id: int) -> dict[str, Any] | None:
    """Legacy helper: flip is_verified to 1 and clear the one-time code."""
    with get_db() as conn:
        conn.execute(
            "UPDATE users SET is_verified = 1, otp_code = NULL, otp_expires_at = NULL WHERE id = ?",
            (user_id,),
        )
    return get_user_by_id(user_id)


def update_preferences(user_id: int, updates: dict[str, Any]) -> dict[str, Any] | None:
    """Persist a partial preference update and return the refreshed user.

    The row is read, merged in Python and written back with one static UPDATE
    statement, so no SQL is ever assembled dynamically.
    """
    clean = {k: v for k, v in updates.items() if k in PREFERENCE_COLUMNS}
    if clean:
        with get_db() as conn:
            row = conn.execute(
                "SELECT language, area_unit, money_format, default_preset,"
                " sound_enabled, music_enabled, units, animated_background"
                " FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
            if row is None:
                return None
            merged = {k: row[k] for k in PREFERENCE_COLUMNS}
            merged.update(clean)
            conn.execute(
                "UPDATE users SET language = ?, area_unit = ?, money_format = ?,"
                " default_preset = ?, sound_enabled = ?, music_enabled = ?,"
                " units = ?, animated_background = ? WHERE id = ?",
                (
                    merged["language"], merged["area_unit"], merged["money_format"],
                    merged["default_preset"], merged["sound_enabled"], merged["music_enabled"],
                    merged["units"], merged["animated_background"], user_id,
                ),
            )
    return get_user_by_id(user_id)


# ---------------------------------------------------------------------------
# Login throttling / account lockout (round 13)
# ---------------------------------------------------------------------------
def lock_remaining_seconds(user: dict[str, Any]) -> int:
    """Seconds left on an active lockout, or 0 when the account is not locked."""
    locked_until = parse_timestamp(user.get("locked_until"))
    if locked_until is None:
        return 0
    remaining = int((locked_until - datetime.now(timezone.utc)).total_seconds())
    return max(0, remaining)


def register_failed_login(
    user_id: int,
    max_attempts: int = MAX_FAILED_LOGINS,
    lock_minutes: int = LOCKOUT_MINUTES,
) -> dict[str, Any]:
    """Count a failed password attempt; lock the account after ``max_attempts``.

    Returns ``{"attempts": int, "locked_until": str | None, "newly_locked": bool}``.
    An expired lock starts a fresh attempt window.
    """
    with get_db() as conn:
        row = conn.execute(
            "SELECT failed_login_attempts, locked_until FROM users WHERE id = ?", (user_id,)
        ).fetchone()
        if row is None:
            return {"attempts": 0, "locked_until": None, "newly_locked": False}
        now = datetime.now(timezone.utc)
        attempts = int(row["failed_login_attempts"] or 0)
        locked_until = parse_timestamp(row["locked_until"])
        if locked_until is not None:
            if locked_until > now:
                return {
                    "attempts": attempts,
                    "locked_until": row["locked_until"],
                    "newly_locked": False,
                }
            attempts = 0  # previous lock expired -> fresh window
        attempts += 1
        newly_locked = attempts >= max_attempts
        locked_value = (
            (now + timedelta(minutes=lock_minutes)).isoformat(timespec="seconds")
            if newly_locked else None
        )
        conn.execute(
            "UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?",
            (attempts, locked_value, user_id),
        )
    return {"attempts": attempts, "locked_until": locked_value, "newly_locked": newly_locked}


def reset_login_failures(user_id: int) -> None:
    with get_db() as conn:
        conn.execute(
            "UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?",
            (user_id,),
        )


# ---------------------------------------------------------------------------
# Sessions (refresh-token rotation, round 13)
# ---------------------------------------------------------------------------
def session_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None


def create_session(
    user_id: int,
    refresh_hash: str,
    csrf_token: str,
    expires_at: str,
    ip: str | None = None,
    user_agent: str | None = None,
) -> dict[str, Any]:
    now = _now()
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO sessions ("
            " user_id, refresh_hash, csrf_token, created_at, rotated_at, last_used_at,"
            " expires_at, ip, user_agent"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                user_id, refresh_hash, csrf_token, now, now, now, expires_at,
                (ip or "")[:64] or None, (user_agent or "")[:200] or None,
            ),
        )
        row = conn.execute("SELECT * FROM sessions WHERE id = ?", (cur.lastrowid,)).fetchone()
    return dict(row)


def get_session(session_id: int) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
    return session_to_dict(row)


def get_session_by_refresh_hash(refresh_hash: str) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM sessions WHERE refresh_hash = ?", (refresh_hash,)
        ).fetchone()
    return session_to_dict(row)


def get_session_by_prev_refresh_hash(prev_hash: str) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM sessions WHERE prev_refresh_hash = ? ORDER BY rotated_at DESC LIMIT 1",
            (prev_hash,),
        ).fetchone()
    return session_to_dict(row)


def rotate_session(
    session_id: int,
    new_refresh_hash: str,
    new_csrf_token: str,
    expires_at: str,
) -> bool:
    """Replace the refresh token hash; the previous hash is kept for reuse detection."""
    now = _now()
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE sessions SET prev_refresh_hash = refresh_hash, refresh_hash = ?,"
            " csrf_token = ?, rotated_at = ?, last_used_at = ?, expires_at = ?"
            " WHERE id = ? AND revoked_at IS NULL",
            (new_refresh_hash, new_csrf_token, now, now, expires_at, session_id),
        )
    return cur.rowcount > 0


def revoke_session(session_id: int) -> bool:
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
            (_now(), session_id),
        )
    return cur.rowcount > 0


def revoke_session_by_refresh_hash(refresh_hash: str) -> bool:
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE sessions SET revoked_at = ? WHERE refresh_hash = ? AND revoked_at IS NULL",
            (_now(), refresh_hash),
        )
    return cur.rowcount > 0


def revoke_all_sessions(user_id: int) -> int:
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
            (_now(), user_id),
        )
    return cur.rowcount


# ---------------------------------------------------------------------------
# Saved farms
# ---------------------------------------------------------------------------
FARM_FIELDS = (
    "n", "p", "k", "ph", "temperature", "humidity", "rainfall", "previous_crop",
    "irrigation_mm",
)


def farm_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    """Shape a saved-farm row like the API's soil payload (N, P, K, ...)."""
    return {
        "id": row["id"],
        "user_id": row["user_id"],
        "name": row["name"],
        "N": row["n"],
        "P": row["p"],
        "K": row["k"],
        "ph": row["ph"],
        "temperature": row["temperature"],
        "humidity": row["humidity"],
        "rainfall": row["rainfall"],
        "previous_crop": row["previous_crop"],
        "irrigation_mm": row["irrigation_mm"],
        "created_at": row["created_at"],
    }


def add_farm(user_id: int, farm: dict[str, Any]) -> dict[str, Any]:
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO saved_farms ("
            " user_id, name, n, p, k, ph, temperature, humidity, rainfall,"
            " previous_crop, irrigation_mm, created_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                user_id, farm["name"], farm.get("n"), farm.get("p"), farm.get("k"),
                farm.get("ph"), farm.get("temperature"), farm.get("humidity"),
                farm.get("rainfall"), farm.get("previous_crop"),
                farm.get("irrigation_mm"), _now(),
            ),
        )
        row = conn.execute("SELECT * FROM saved_farms WHERE id = ?", (cur.lastrowid,)).fetchone()
    return farm_to_dict(row)


def list_farms(
    user_id: int, limit: int = DEFAULT_PAGE_LIMIT, offset: int = 0
) -> list[dict[str, Any]]:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM saved_farms WHERE user_id = ?"
            " ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
            (user_id, limit, offset),
        ).fetchall()
    return [farm_to_dict(row) for row in rows]


def count_farms(user_id: int) -> int:
    with get_db() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS n FROM saved_farms WHERE user_id = ?", (user_id,)
        ).fetchone()
    return int(row["n"])


def delete_farm(user_id: int, farm_id: int) -> bool:
    with get_db() as conn:
        cur = conn.execute(
            "DELETE FROM saved_farms WHERE id = ? AND user_id = ?", (farm_id, user_id)
        )
    return cur.rowcount > 0


# ---------------------------------------------------------------------------
# Saved animal farms (round 10)
# ---------------------------------------------------------------------------
ANIMAL_FARM_FIELDS = (
    "farm_name", "animal_type", "herd_size", "shed_area_sqft", "feed_cost_per_day",
    "monthly_profit_est", "water_liters", "temperature_c",
)


def animal_farm_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    """Shape a saved-animal-farm row for the API."""
    return {
        "id": row["id"],
        "user_id": row["user_id"],
        "farm_name": row["farm_name"],
        "animal_type": row["animal_type"],
        "herd_size": int(row["herd_size"]),
        "shed_area_sqft": row["shed_area_sqft"],
        "feed_cost_per_day": row["feed_cost_per_day"],
        "monthly_profit_est": row["monthly_profit_est"],
        "water_liters": row["water_liters"],
        "temperature_c": row["temperature_c"],
        "created_at": row["created_at"],
    }


def add_animal_farm(user_id: int, farm: dict[str, Any]) -> dict[str, Any]:
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO saved_animal_farms ("
            " user_id, farm_name, animal_type, herd_size, shed_area_sqft,"
            " feed_cost_per_day, monthly_profit_est, water_liters, temperature_c, created_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                user_id, farm.get("farm_name"), farm.get("animal_type"), farm.get("herd_size"),
                farm.get("shed_area_sqft"), farm.get("feed_cost_per_day"),
                farm.get("monthly_profit_est"), farm.get("water_liters"),
                farm.get("temperature_c"), _now(),
            ),
        )
        row = conn.execute(
            "SELECT * FROM saved_animal_farms WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
    return animal_farm_to_dict(row)


def list_animal_farms(
    user_id: int, limit: int = DEFAULT_PAGE_LIMIT, offset: int = 0
) -> list[dict[str, Any]]:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM saved_animal_farms WHERE user_id = ?"
            " ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
            (user_id, limit, offset),
        ).fetchall()
    return [animal_farm_to_dict(row) for row in rows]


def count_animal_farms(user_id: int) -> int:
    with get_db() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS n FROM saved_animal_farms WHERE user_id = ?", (user_id,)
        ).fetchone()
    return int(row["n"])


def delete_animal_farm(user_id: int, farm_id: int) -> bool:
    with get_db() as conn:
        cur = conn.execute(
            "DELETE FROM saved_animal_farms WHERE id = ? AND user_id = ?",
            (farm_id, user_id),
        )
    return cur.rowcount > 0


# ---------------------------------------------------------------------------
# Custom crops (round 11)
# ---------------------------------------------------------------------------
CUSTOM_CROP_FIELDS = (
    "name", "category", "water_need", "duration_days",
    "ideal_ph_min", "ideal_ph_max", "est_profit_per_ha",
)


def custom_crop_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    """Shape a custom-crop row for the API."""
    return {
        "id": row["id"],
        "user_id": row["user_id"],
        "name": row["name"],
        "category": row["category"],
        "water_need": row["water_need"],
        "duration_days": int(row["duration_days"]),
        "ideal_ph_min": row["ideal_ph_min"],
        "ideal_ph_max": row["ideal_ph_max"],
        "est_profit_per_ha": row["est_profit_per_ha"],
        "created_at": row["created_at"],
    }


def add_custom_crop(user_id: int, crop: dict[str, Any]) -> dict[str, Any]:
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO custom_crops ("
            " user_id, name, category, water_need, duration_days,"
            " ideal_ph_min, ideal_ph_max, est_profit_per_ha, created_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                user_id, crop.get("name"), crop.get("category"), crop.get("water_need"),
                crop.get("duration_days"), crop.get("ideal_ph_min"),
                crop.get("ideal_ph_max"), crop.get("est_profit_per_ha"), _now(),
            ),
        )
        row = conn.execute(
            "SELECT * FROM custom_crops WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
    return custom_crop_to_dict(row)


def get_custom_crop(user_id: int, crop_id: int) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM custom_crops WHERE id = ? AND user_id = ?", (crop_id, user_id)
        ).fetchone()
    return custom_crop_to_dict(row) if row is not None else None


def custom_crop_names(user_id: int) -> set[str]:
    """All lower-cased custom crop names for duplicate checks (owner-scoped)."""
    with get_db() as conn:
        rows = conn.execute(
            "SELECT name FROM custom_crops WHERE user_id = ?", (user_id,)
        ).fetchall()
    return {str(row["name"]).lower() for row in rows}


def list_custom_crops(
    user_id: int, limit: int = DEFAULT_PAGE_LIMIT, offset: int = 0
) -> list[dict[str, Any]]:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM custom_crops WHERE user_id = ?"
            " ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
            (user_id, limit, offset),
        ).fetchall()
    return [custom_crop_to_dict(row) for row in rows]


def count_custom_crops(user_id: int) -> int:
    with get_db() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS n FROM custom_crops WHERE user_id = ?", (user_id,)
        ).fetchone()
    return int(row["n"])


def delete_custom_crop(user_id: int, crop_id: int) -> bool:
    with get_db() as conn:
        cur = conn.execute(
            "DELETE FROM custom_crops WHERE id = ? AND user_id = ?", (crop_id, user_id)
        )
    return cur.rowcount > 0


# ---------------------------------------------------------------------------
# Custom animals (round 11)
# ---------------------------------------------------------------------------
CUSTOM_ANIMAL_FIELDS = (
    "name", "category", "daily_feed_cost", "daily_water_l",
    "shed_area_per_unit_sqft", "est_monthly_profit_per_unit",
)


def custom_animal_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    """Shape a custom-animal row for the API (also carries its picker id)."""
    return {
        "id": row["id"],
        "user_id": row["user_id"],
        "name": row["name"],
        "category": row["category"],
        "daily_feed_cost": row["daily_feed_cost"],
        "daily_water_l": row["daily_water_l"],
        "shed_area_per_unit_sqft": row["shed_area_per_unit_sqft"],
        "est_monthly_profit_per_unit": row["est_monthly_profit_per_unit"],
        "created_at": row["created_at"],
    }


def add_custom_animal(user_id: int, animal: dict[str, Any]) -> dict[str, Any]:
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO custom_animals ("
            " user_id, name, category, daily_feed_cost, daily_water_l,"
            " shed_area_per_unit_sqft, est_monthly_profit_per_unit, created_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                user_id, animal.get("name"), animal.get("category"),
                animal.get("daily_feed_cost"), animal.get("daily_water_l"),
                animal.get("shed_area_per_unit_sqft"),
                animal.get("est_monthly_profit_per_unit"), _now(),
            ),
        )
        row = conn.execute(
            "SELECT * FROM custom_animals WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
    return custom_animal_to_dict(row)


def get_custom_animal(user_id: int, animal_id: int) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM custom_animals WHERE id = ? AND user_id = ?",
            (animal_id, user_id),
        ).fetchone()
    return custom_animal_to_dict(row) if row is not None else None


def custom_animal_names(user_id: int) -> set[str]:
    """All lower-cased custom animal names for duplicate checks (owner-scoped)."""
    with get_db() as conn:
        rows = conn.execute(
            "SELECT name FROM custom_animals WHERE user_id = ?", (user_id,)
        ).fetchall()
    return {str(row["name"]).lower() for row in rows}


def list_custom_animals(
    user_id: int, limit: int = DEFAULT_PAGE_LIMIT, offset: int = 0
) -> list[dict[str, Any]]:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM custom_animals WHERE user_id = ?"
            " ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
            (user_id, limit, offset),
        ).fetchall()
    return [custom_animal_to_dict(row) for row in rows]


def count_custom_animals(user_id: int) -> int:
    with get_db() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS n FROM custom_animals WHERE user_id = ?", (user_id,)
        ).fetchone()
    return int(row["n"])


def delete_custom_animal(user_id: int, animal_id: int) -> bool:
    with get_db() as conn:
        cur = conn.execute(
            "DELETE FROM custom_animals WHERE id = ? AND user_id = ?", (animal_id, user_id)
        )
    return cur.rowcount > 0
