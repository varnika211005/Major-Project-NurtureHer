from uuid import uuid4

from app.core.config import Settings
from app.core.security import UserRole
from app.infra.config_audit import audit_production_config
from app.models.user import User
from app.services import notification
from app.services.notification import NotificationService
from app.services.sms_provider import DisabledSMSProvider, get_sms_provider

PROD_SECRETS = {"jwt_secret_key": "x9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4", "encryption_key": "y9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4"}


async def _mother(db_session) -> User:
    user = User(
        id=uuid4(), name="Sms Mother", email=f"sms-{uuid4().hex[:8]}@example.com", password_hash="x" * 60,
        role=UserRole.MOTHER, preferred_language="en", is_active=True, is_verified=True, phone="+919999999999",
    )
    db_session.add(user)
    await db_session.commit()
    return user


def test_none_provider_sends_nothing(monkeypatch):
    monkeypatch.setattr("app.services.sms_provider.settings.sms_provider", "none")
    provider = get_sms_provider()
    assert isinstance(provider, DisabledSMSProvider)
    assert provider.send_sms("+910000000000", "hi") is False


def test_production_audit_accepts_none_without_twilio():
    result = audit_production_config(
        Settings(environment="production", sms_provider="none", database_url="postgresql+asyncpg://u:p@db:5432/d",
                 redis_url="redis://redis:6379/0", backend_cors_origins="https://app.example.com", **PROD_SECRETS)
    )
    assert result.ok, result.errors


def test_production_audit_rejects_unknown_provider():
    result = audit_production_config(Settings(environment="production", sms_provider="noen"))
    assert any("SMS_PROVIDER must be" in e for e in result.errors)


async def test_disabled_sms_skips_queue(db_session, monkeypatch):
    monkeypatch.setattr(notification.settings, "sms_provider", "none")

    def must_not_queue(*args):
        raise AssertionError("SMS must not be queued when disabled")

    monkeypatch.setattr("app.workers.tasks.send_sms_alert.delay", must_not_queue)
    alert = await NotificationService(db_session).queue_sms_alert(await _mother(db_session), "Urgent")
    assert alert.sent_status == "skipped_sms_disabled"


async def test_broker_failure_does_not_break_request(db_session, monkeypatch):
    monkeypatch.setattr(notification.settings, "sms_provider", "twilio")

    def broker_down(*args):
        raise ConnectionError("broker unreachable")

    monkeypatch.setattr("app.workers.tasks.send_sms_alert.delay", broker_down)
    alert = await NotificationService(db_session).queue_sms_alert(await _mother(db_session), "Urgent")
    assert alert.sent_status == "queue_failed"


async def test_slow_broker_times_out(db_session, monkeypatch):
    import time

    monkeypatch.setattr(notification.settings, "sms_provider", "twilio")
    monkeypatch.setattr(notification, "QUEUE_TIMEOUT_SECONDS", 0.05)
    monkeypatch.setattr("app.workers.tasks.send_sms_alert.delay", lambda *args: time.sleep(0.5))
    alert = await NotificationService(db_session).queue_sms_alert(await _mother(db_session), "Urgent")
    assert alert.sent_status == "queue_failed"
