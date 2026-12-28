import smtplib

import pytest

from app.core.config import Settings
from app.infra.config_audit import audit_production_config
from app.services import email_service


class FakeSMTP:
    sent: list = []

    def __init__(self, host, port, timeout=None, context=None):
        self.host, self.port = host, port
        self.calls: list[str] = []

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def starttls(self, context=None):
        self.calls.append("starttls")

    def login(self, user, password):
        self.calls.append("login")

    def send_message(self, message):
        FakeSMTP.sent.append((self, message))


@pytest.fixture
def smtp_settings(monkeypatch):
    monkeypatch.setattr(email_service.settings, "smtp_host", "smtp.example.com")
    monkeypatch.setattr(email_service.settings, "smtp_from", "NurtureHer <no-reply@example.com>")
    monkeypatch.setattr(email_service.settings, "smtp_user", "user")
    monkeypatch.setattr(email_service.settings, "smtp_password", "app-password")
    monkeypatch.setattr(email_service.settings, "frontend_url", "https://app.example.com/")
    FakeSMTP.sent = []


def test_reset_link_points_at_frontend_login(smtp_settings):
    assert email_service.password_reset_link("a.b/c") == "https://app.example.com/login?reset_token=a.b%2Fc"


def test_send_uses_starttls_on_587(smtp_settings, monkeypatch):
    monkeypatch.setattr(email_service.settings, "smtp_port", 587)
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    assert email_service.send_email("mother@example.com", "Subject", "Body") is True
    server, message = FakeSMTP.sent[0]
    assert server.calls == ["starttls", "login"]
    assert message["To"] == "mother@example.com"


def test_send_uses_ssl_on_465(smtp_settings, monkeypatch):
    monkeypatch.setattr(email_service.settings, "smtp_port", 465)
    monkeypatch.setattr(smtplib, "SMTP_SSL", FakeSMTP)
    assert email_service.send_email("mother@example.com", "Subject", "Body") is True
    assert FakeSMTP.sent[0][0].calls == ["login"]


def test_send_failure_returns_false(smtp_settings, monkeypatch):
    def boom(*args, **kwargs):
        raise OSError("unreachable")

    monkeypatch.setattr(smtplib, "SMTP", boom)
    monkeypatch.setattr(email_service.settings, "smtp_port", 587)
    assert email_service.send_email("mother@example.com", "Subject", "Body") is False


def test_send_without_config_returns_false(monkeypatch):
    monkeypatch.setattr(email_service.settings, "smtp_host", None)
    assert email_service.send_email("mother@example.com", "Subject", "Body") is False


async def test_reset_email_contains_link(smtp_settings, monkeypatch):
    monkeypatch.setattr(email_service.settings, "smtp_port", 587)
    monkeypatch.setattr(smtplib, "SMTP", FakeSMTP)
    assert await email_service.send_password_reset_email("mother@example.com", "tok123") is True
    assert "https://app.example.com/login?reset_token=tok123" in FakeSMTP.sent[0][1].get_content()


def test_production_audit_warns_without_smtp():
    result = audit_production_config(Settings(environment="production", smtp_host=None, smtp_from=None))
    assert any("SMTP_HOST" in w for w in result.warnings)
    assert not any("SMTP" in e for e in result.errors)


def test_development_audit_has_no_smtp_warning():
    assert audit_production_config(Settings(environment="development")).warnings == []


async def _post_forgot(db_session, email: str):
    from uuid import uuid4

    from httpx import ASGITransport, AsyncClient

    from app.core.database import get_db
    from app.core.security import UserRole
    from app.main import app
    from app.models.user import User

    db_session.add(
        User(
            id=uuid4(), name="Mail Mother", email="mail-mother@example.com", password_hash="x" * 60,
            role=UserRole.MOTHER, preferred_language="en", is_active=True, is_verified=True,
        )
    )
    await db_session.commit()

    async def override_db():
        yield db_session

    app.dependency_overrides[get_db] = override_db
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            return await client.post("/api/v1/auth/forgot-password", json={"email": email})
    finally:
        app.dependency_overrides.pop(get_db, None)


async def test_production_emails_link_and_hides_token(db_session, monkeypatch):
    from app.api.routes import auth as auth_routes

    sent: list[tuple[str, str]] = []

    async def fake_send(to_address, token):
        sent.append((to_address, token))
        return True

    monkeypatch.setattr(auth_routes.settings, "environment", "production")
    monkeypatch.setattr(auth_routes, "send_password_reset_email", fake_send)
    response = await _post_forgot(db_session, "Mail-Mother@example.com")
    assert response.status_code == 200
    assert response.json()["reset_token"] is None
    assert sent and sent[0][0] == "mail-mother@example.com" and len(sent[0][1]) > 20


async def test_development_shows_token_and_sends_nothing(db_session, monkeypatch):
    from app.api.routes import auth as auth_routes

    async def fail_send(*args):
        raise AssertionError("must not send email in development")

    monkeypatch.setattr(auth_routes, "send_password_reset_email", fail_send)
    response = await _post_forgot(db_session, "mail-mother@example.com")
    assert response.status_code == 200
    assert response.json()["reset_token"]
