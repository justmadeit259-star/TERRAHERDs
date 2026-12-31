"""Structured, rotating logging for TerraHerd (round 13).

- ``logs/app.log`` receives application + access logs (rotating, 5 MB x 5).
- ``logs/security.log`` receives security events (failed logins, lockouts,
  token reuse, deletions, CSRF/rate-limit rejections) with timestamp, IP and
  endpoint. Passwords, OTPs and cookies/tokens are never logged.
- Every record can carry the current ``X-Request-ID`` (context variable).

The logs directory is git-ignored. Stack traces stay in these local files;
API clients only ever receive a generic JSON error plus the request id.
"""

from __future__ import annotations

import contextvars
import logging
import os
import re
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

from .config import ROOT

LOG_DIR = ROOT / "logs"
APP_LOG_PATH = LOG_DIR / "app.log"
SECURITY_LOG_PATH = LOG_DIR / "security.log"

_MAX_BYTES = 5 * 1024 * 1024
_BACKUP_COUNT = 5

request_id_var: contextvars.ContextVar[str] = contextvars.ContextVar("cropwise_request_id", default="-")


class _RequestIdFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        if not hasattr(record, "request_id") or not record.request_id:
            record.request_id = request_id_var.get()
        return True


def _rotating(path: Path, formatter: logging.Formatter, level: int) -> logging.Handler:
    path.parent.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(str(path), maxBytes=_MAX_BYTES, backupCount=_BACKUP_COUNT, encoding="utf-8")
    handler.setLevel(level)
    handler.setFormatter(formatter)
    handler.addFilter(_RequestIdFilter())
    return handler


_configured = False


def setup_logging() -> None:
    """Attach rotating file handlers once per process (safe on re-import)."""
    global _configured
    if _configured:
        return
    _configured = True

    app_formatter = logging.Formatter(
        "%(asctime)s %(levelname)s [%(name)s] [request_id=%(request_id)s] %(message)s"
    )
    security_formatter = logging.Formatter(
        "%(asctime)s [request_id=%(request_id)s] %(message)s"
    )

    root = logging.getLogger("cropwise")
    root.setLevel(logging.INFO)
    root.propagate = False
    if not any(isinstance(h, RotatingFileHandler) for h in root.handlers):
        root.addHandler(_rotating(APP_LOG_PATH, app_formatter, logging.INFO))

    security = logging.getLogger("cropwise.security")
    security.setLevel(logging.INFO)
    security.propagate = True
    if not any(isinstance(h, RotatingFileHandler) for h in security.handlers):
        security.addHandler(_rotating(SECURITY_LOG_PATH, security_formatter, logging.INFO))


app_logger = logging.getLogger("cropwise.app")
access_logger = logging.getLogger("cropwise.access")
security_logger = logging.getLogger("cropwise.security")

_SAFE_VALUE = re.compile(r"[\x00-\x1f\x7f]+")


def _clean(value: Any, limit: int = 120) -> str:
    text = _SAFE_VALUE.sub(" ", str(value))
    text = text.replace('"', "'").strip()
    return text[:limit]


def client_ip(request: Any) -> str:
    """Best-effort client IP shared by rate limiting, sessions and security logs.

    The socket peer address is used unless ``CROPWISE_TRUST_PROXY`` is truthy
    (``1``/``true``/``yes``/``on``), in which case the first ``X-Forwarded-For``
    hop is used. Only enable that behind a reverse proxy you control, since
    clients can spoof the header otherwise.
    """
    if request is None:
        return "-"
    try:
        if (os.getenv("CROPWISE_TRUST_PROXY") or "").strip().lower() in ("1", "true", "yes", "on"):
            forwarded = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
            if forwarded:
                return forwarded[:64]
        return request.client.host if request.client else "-"
    except Exception:  # pragma: no cover - defensive only
        return "-"


def log_security(event: str, request: Any = None, **fields: Any) -> None:
    """Write one structured security event. Never pass secrets in ``fields``."""
    ip = "-"
    endpoint = "-"
    if request is not None:
        try:
            ip = client_ip(request)
            endpoint = f"{request.method} {request.url.path}"
        except Exception:  # pragma: no cover - defensive only
            pass
    parts = [f"event={_clean(event, 60)}", f"ip={_clean(ip, 64)}", f'endpoint="{_clean(endpoint)}"']
    for key, value in fields.items():
        if value is None:
            continue
        safe_key = _clean(key, 40)
        if isinstance(value, (int, float, bool)):
            parts.append(f"{safe_key}={value}")
        else:
            parts.append(f'{safe_key}="{_clean(value)}"')
    security_logger.info(" ".join(parts))
