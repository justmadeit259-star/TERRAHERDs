"""One-time email verification codes and SMTP delivery.

Settings come from the environment (loaded from the repo-root ``.env`` by
``cropwise.config``):

    SMTP_HOST            default ``smtp.gmail.com``
    SMTP_PORT            default ``587`` (STARTTLS; port 465 uses implicit TLS)
    SMTP_EMAIL           sender / login address
    SMTP_APP_PASSWORD    sender password (for Gmail, a 16-char App Password)

Any SMTP provider works, and any recipient domain is accepted. When
``SMTP_EMAIL`` or ``SMTP_APP_PASSWORD`` is missing the code is written to the
server log instead of being emailed, so local development works without
credentials while real deployments send real mail.
"""

from __future__ import annotations

import logging
import os
import secrets
import smtplib
import ssl
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

logger = logging.getLogger("cropwise.mailer")

OTP_LENGTH = 6
OTP_TTL_MINUTES = 10
DEFAULT_SMTP_HOST = "smtp.gmail.com"
DEFAULT_SMTP_PORT = 587
SMTP_TIMEOUT_SECONDS = 15


class EmailSendError(RuntimeError):
    """Raised when the verification email could not be handed to the SMTP server."""


@dataclass(frozen=True)
class SmtpSettings:
    host: str
    port: int
    email: str
    password: str

    @property
    def configured(self) -> bool:
        return bool(self.email and self.password)


def smtp_settings() -> SmtpSettings:
    """Read SMTP settings at call time so .env changes and tests take effect."""
    host = (os.getenv("SMTP_HOST") or DEFAULT_SMTP_HOST).strip() or DEFAULT_SMTP_HOST
    try:
        port = int((os.getenv("SMTP_PORT") or str(DEFAULT_SMTP_PORT)).strip())
        if not 1 <= port <= 65535:
            port = DEFAULT_SMTP_PORT
    except ValueError:
        port = DEFAULT_SMTP_PORT
    return SmtpSettings(
        host=host,
        port=port,
        email=(os.getenv("SMTP_EMAIL") or "").strip(),
        password=(os.getenv("SMTP_APP_PASSWORD") or "").strip(),
    )


def generate_otp() -> str:
    """Return a cryptographically random 6-digit code (zero-padded)."""
    return f"{secrets.randbelow(10 ** OTP_LENGTH):0{OTP_LENGTH}d}"


def otp_expiry() -> datetime:
    return datetime.now(timezone.utc) + timedelta(minutes=OTP_TTL_MINUTES)


def to_iso(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds")


def otp_is_expired(expires_at: str | None, *, now: datetime | None = None) -> bool:
    """True when the stored ISO timestamp is missing, unreadable or in the past."""
    if not expires_at:
        return True
    try:
        moment = datetime.fromisoformat(expires_at)
    except (TypeError, ValueError):
        return True
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return (now or datetime.now(timezone.utc)) >= moment


def _otp_message(settings: SmtpSettings, to_email: str, name: str, otp: str) -> EmailMessage:
    greeting = f"Hi {name}," if name else "Hi,"
    text = (
        f"{greeting}\n\n"
        f"Your CropWise verification code is: {otp}\n\n"
        f"Enter this 6-digit code to finish creating your account. "
        f"It expires in {OTP_TTL_MINUTES} minutes.\n\n"
        "If you did not sign up for CropWise, you can ignore this email.\n"
    )
    html = (
        "<div style=\"font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;"
        "max-width:440px;margin:0 auto;padding:24px;color:#0f172a\">"
        "<h2 style=\"margin:0 0 8px;font-size:18px\">Verify your CropWise email</h2>"
        f"<p style=\"margin:0 0 16px;color:#475569\">{greeting}</p>"
        "<p style=\"margin:0 0 6px;color:#475569\">Your 6-digit verification code is:</p>"
        "<p style=\"margin:0 0 16px;font-size:32px;font-weight:700;letter-spacing:8px;"
        f"color:#047857\">{otp}</p>"
        f"<p style=\"margin:0 0 16px;color:#475569\">It expires in {OTP_TTL_MINUTES} minutes. "
        "If you did not sign up for CropWise, you can ignore this email.</p>"
        "</div>"
    )
    message = EmailMessage()
    message["Subject"] = f"{otp} is your CropWise verification code"
    message["From"] = f"CropWise <{settings.email}>"
    message["To"] = to_email
    message.set_content(text)
    message.add_alternative(html, subtype="html")
    return message


def send_otp_email(to_email: str, name: str, otp: str) -> bool:
    """Email an OTP to ``to_email``.

    Returns True when the SMTP server accepted the message and False when SMTP
    is not configured (development mode: the code is logged to the server
    console instead). Raises :class:`EmailSendError` if delivery fails.
    """
    settings = smtp_settings()
    if not settings.configured:
        logger.warning(
            "SMTP is not configured (set SMTP_EMAIL and SMTP_APP_PASSWORD in .env). "
            "Development mode: verification code for %s is %s (valid for %d minutes).",
            to_email,
            otp,
            OTP_TTL_MINUTES,
        )
        return False

    message = _otp_message(settings, to_email, name, otp)
    context = ssl.create_default_context()
    try:
        if settings.port == 465:
            with smtplib.SMTP_SSL(
                settings.host, settings.port, timeout=SMTP_TIMEOUT_SECONDS, context=context
            ) as server:
                server.login(settings.email, settings.password)
                server.send_message(message)
        else:
            with smtplib.SMTP(settings.host, settings.port, timeout=SMTP_TIMEOUT_SECONDS) as server:
                server.ehlo()
                server.starttls(context=context)
                server.ehlo()
                server.login(settings.email, settings.password)
                server.send_message(message)
    except (smtplib.SMTPException, OSError, ssl.SSLError) as exc:
        logger.error("Could not send verification email to %s: %s", to_email, exc)
        raise EmailSendError(str(exc)) from exc
    return True
