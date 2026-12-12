"""Outgoing email over SMTP (Gmail App Password, Brevo, or any STARTTLS/SSL relay).

Only used in production, for password-reset links. Port 465 uses implicit TLS; any other port
uses STARTTLS. Failures are logged and reported as False; they never reach the API caller, so a
forgot-password response never reveals whether the address exists or whether delivery worked.
"""

from __future__ import annotations

import asyncio
import logging
import smtplib
import ssl
from email.message import EmailMessage
from urllib.parse import quote

from app.core.config import settings

logger = logging.getLogger(__name__)

SMTP_TIMEOUT_SECONDS = 20


def smtp_configured() -> bool:
    return bool(settings.smtp_host and settings.smtp_from)


def password_reset_link(token: str) -> str:
    return f"{settings.frontend_url.rstrip('/')}/login?reset_token={quote(token, safe='')}"


def send_email(to_address: str, subject: str, body: str) -> bool:
    if not smtp_configured():
        logger.error("SMTP is not configured (SMTP_HOST/SMTP_FROM); email not sent")
        return False
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = to_address
    message["Subject"] = subject
    message.set_content(body)
    context = ssl.create_default_context()
    try:
        if settings.smtp_port == 465:
            server: smtplib.SMTP = smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=SMTP_TIMEOUT_SECONDS, context=context)
        else:
            server = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=SMTP_TIMEOUT_SECONDS)
        with server:
            if settings.smtp_port != 465:
                server.starttls(context=context)
            if settings.smtp_user and settings.smtp_password:
                server.login(settings.smtp_user, settings.smtp_password)
            server.send_message(message)
        return True
    except (smtplib.SMTPException, OSError) as exc:
        logger.error("SMTP send failed: %s", exc.__class__.__name__)
        return False


def password_reset_body(link: str) -> str:
    return (
        "Hello,\n\n"
        "We received a request to reset your NurtureHer password. Open the link below within 15 minutes "
        "to choose a new password (it can be used once):\n\n"
        f"{link}\n\n"
        "If you did not ask for this, you can ignore this email; your password will not change.\n\n"
        "NurtureHer\n"
    )


async def send_password_reset_email(to_address: str, token: str) -> bool:
    body = password_reset_body(password_reset_link(token))
    return await asyncio.to_thread(send_email, to_address, "Reset your NurtureHer password", body)
