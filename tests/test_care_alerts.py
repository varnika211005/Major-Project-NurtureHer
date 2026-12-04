"""E4 live care-team alerts: who receives which alert, consent, grouping, delivery and acknowledgement."""

import json
from collections.abc import AsyncIterator
from datetime import datetime, timedelta, timezone

import app.models  # noqa: F401
import pytest
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.api.deps import get_current_user
from app.core.database import Base, get_db
from app.core.security import UserRole
from app.main import app
from app.models.audit import AuditLog
from app.models.care_alert import CareAlert, CareAlertRecipient
from app.models.carecircle import CareCircleAccess
from app.models.doctor import DoctorPatient
from app.models.user import User
from app.schemas.health import PPDAssessmentRequest
from app.services import care_alerts
from app.services.ai_chat_engine import AIChatEngine
from app.services.health import PPDService

BASE = "/api/v1/care-alerts"


@pytest.fixture
async def factory() -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    yield async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    await engine.dispose()


async def _user(db: AsyncSession, role: UserRole, name: str) -> User:
    user = User(
        name=name,
        email=f"{name.lower().replace(' ', '.')}@example.com",
        password_hash="test-hash",
        role=role,
        preferred_language="en",
        is_active=True,
        is_verified=True,
    )
    db.add(user)
    await db.flush()
    return user


@pytest.fixture
async def world(factory):
    async with factory() as db:
        mother = await _user(db, UserRole.MOTHER, "Mother One")
        doctor = await _user(db, UserRole.DOCTOR, "Doctor One")
        other_doctor = await _user(db, UserRole.DOCTOR, "Doctor Two")
        emergency_cg = await _user(db, UserRole.CAREGIVER, "Caregiver Emergency")
        wellness_cg = await _user(db, UserRole.CAREGIVER, "Caregiver Wellness")
        no_consent_cg = await _user(db, UserRole.CAREGIVER, "Caregiver None")
        pending_cg = await _user(db, UserRole.CAREGIVER, "Caregiver Pending")
        db.add(DoctorPatient(doctor_id=doctor.id, patient_id=mother.id, status="active"))
        now = datetime.now(timezone.utc)
        db.add(CareCircleAccess(user_id=mother.id, requester_id=emergency_cg.id, status="approved", responded_at=now, share_emergency=True))
        db.add(
            CareCircleAccess(
                user_id=mother.id,
                requester_id=wellness_cg.id,
                status="approved",
                responded_at=now,
                share_emergency=True,
                share_wellness_summary=True,
            )
        )
        db.add(CareCircleAccess(user_id=mother.id, requester_id=no_consent_cg.id, status="approved", responded_at=now))
        db.add(CareCircleAccess(user_id=mother.id, requester_id=pending_cg.id, status="pending", share_emergency=True))
        await db.commit()
        return {
            "mother": mother,
            "doctor": doctor,
            "other_doctor": other_doctor,
            "emergency_cg": emergency_cg,
            "wellness_cg": wellness_cg,
            "no_consent_cg": no_consent_cg,
            "pending_cg": pending_cg,
        }


async def _recipients(db: AsyncSession, alert_type: str | None = None) -> dict:
    stmt = select(CareAlertRecipient.recipient_id, CareAlertRecipient.recipient_role).join(CareAlert)
    if alert_type:
        stmt = stmt.where(CareAlert.alert_type == alert_type)
    return {rid: role for rid, role in (await db.execute(stmt)).all()}


def _offline_engine(db: AsyncSession, monkeypatch) -> AIChatEngine:
    engine = AIChatEngine(db)
    monkeypatch.setattr(engine.gemini, "api_key", "")
    return engine


async def test_urgent_chat_alerts_doctor_and_emergency_caregivers_only(factory, world, monkeypatch):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        await _offline_engine(db, monkeypatch).send_mother_message(user=mother, message="I want to kill myself", language="en")
        got = await _recipients(db)
        alert = (await db.scalars(select(CareAlert))).one()
    assert alert.alert_type == "self_harm" and alert.source == "chat"
    assert got == {
        world["doctor"].id: "doctor",
        world["emergency_cg"].id: "caregiver",
        world["wellness_cg"].id: "caregiver",
        world["mother"].id: "mother",
    }


async def test_urgent_medical_chat_raises_urgent_alert(factory, world, monkeypatch):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        await _offline_engine(db, monkeypatch).send_mother_message(user=mother, message="I have heavy bleeding", language="en")
        alert = (await db.scalars(select(CareAlert))).one()
    assert alert.alert_type == "urgent_medical"


async def test_ordinary_sad_or_tired_messages_raise_no_alert(factory, world, monkeypatch):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        engine = _offline_engine(db, monkeypatch)
        for text in ("I feel a bit sad today", "I am so tired after the night feeds"):
            await engine.send_mother_message(user=mother, message=text, language="en")
        assert (await db.scalars(select(CareAlert))).all() == []


async def test_high_epds_needs_wellness_scope_for_caregivers(factory, world):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        await PPDService(db).assess(mother, PPDAssessmentRequest(answers=[2, 2, 2, 2, 2, 2, 2, 0, 0, 0]))
        got = await _recipients(db, "high_depression")
    assert got == {world["doctor"].id: "doctor", world["wellness_cg"].id: "caregiver", world["mother"].id: "mother"}


async def test_epds_item_ten_nonzero_is_self_harm_even_with_low_score(factory, world):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        await PPDService(db).assess(mother, PPDAssessmentRequest(answers=[0, 0, 0, 0, 0, 0, 0, 0, 0, 1]))
        alert = (await db.scalars(select(CareAlert))).one()
    assert alert.alert_type == "self_harm" and alert.source == "epds"


async def test_low_epds_raises_no_alert(factory, world):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        await PPDService(db).assess(mother, PPDAssessmentRequest(answers=[1, 1, 1, 1, 1, 0, 0, 0, 0, 0]))
        assert (await db.scalars(select(CareAlert))).all() == []


async def test_repeated_triggers_within_30_minutes_are_grouped(factory, world):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        for _ in range(3):
            await care_alerts.raise_alert(db, mother=mother, alert_type="self_harm", source="chat")
        alerts = (await db.scalars(select(CareAlert))).all()
        assert len(alerts) == 1 and alerts[0].trigger_count == 3
        rows = (await db.scalars(select(CareAlertRecipient).where(CareAlertRecipient.recipient_id == world["doctor"].id))).all()
        assert len(rows) == 1
        # Past the window a new alert is raised.
        alerts[0].last_triggered_at = datetime.now(timezone.utc) - timedelta(minutes=31)
        await db.commit()
        await care_alerts.raise_alert(db, mother=mother, alert_type="self_harm", source="chat")
        assert len((await db.scalars(select(CareAlert))).all()) == 2


async def test_revoking_consent_stops_caregiver_alerts_at_once(factory, world):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        await care_alerts.raise_alert(db, mother=mother, alert_type="urgent_medical", source="chat")
        caregiver = await db.get(User, world["emergency_cg"].id)
        assert len(await care_alerts.list_for_user(db, caregiver)) == 1
        access = await db.scalar(select(CareCircleAccess).where(CareCircleAccess.requester_id == caregiver.id))
        access.status = "revoked"
        access.revoked_at = datetime.now(timezone.utc)
        await db.commit()
        # Already-raised alert is hidden and cannot be acknowledged; new alerts skip this caregiver.
        assert await care_alerts.list_for_user(db, caregiver) == []
        alert = await db.scalar(select(CareAlert))
        assert await care_alerts.acknowledge(db, caregiver, alert.id) is False
        await care_alerts.raise_alert(db, mother=mother, alert_type="self_harm", source="chat")
        assert caregiver.id not in await _recipients(db, "self_harm")
        assert world["doctor"].id in await _recipients(db, "self_harm")


async def test_no_care_team_means_no_alert(factory):
    async with factory() as db:
        lonely = await _user(db, UserRole.MOTHER, "Mother Alone")
        await db.commit()
        assert await care_alerts.raise_alert(db, mother=lonely, alert_type="self_harm", source="chat") is None
        assert (await db.scalars(select(CareAlert))).all() == []


@pytest.fixture
async def client(factory) -> AsyncIterator[tuple[AsyncClient, dict]]:
    current: dict[str, User | None] = {"user": None}

    async def override_db() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    async def override_current_user() -> User:
        if current["user"] is None:
            raise HTTPException(status_code=401, detail="Not authenticated")
        return current["user"]

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
            yield c, current
    finally:
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_current_user, None)


async def test_api_delivers_acknowledges_and_audits_without_message_text(factory, world, client):
    http, current = client
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        await care_alerts.raise_alert(db, mother=mother, alert_type="self_harm", source="chat")

    current["user"] = world["doctor"]
    body = (await http.get(BASE)).json()
    assert body["unread_count"] == 1 and body["sound_enabled"] is True
    alert = body["alerts"][0]
    assert alert["mother_name"] == "Mother One" and alert["alert_type"] == "self_harm"
    assert set(alert) == {
        "id", "alert_type", "created_at", "last_triggered_at", "trigger_count", "mother_id",
        "mother_name", "recipient_role", "delivered_at", "acknowledged_at",
    }
    assert (await http.post(f"{BASE}/{alert['id']}/acknowledge")).status_code == 204
    assert (await http.get(BASE)).json()["unread_count"] == 0

    # Another doctor cannot see or acknowledge it.
    current["user"] = world["other_doctor"]
    assert (await http.get(BASE)).json()["alerts"] == []
    assert (await http.post(f"{BASE}/{alert['id']}/acknowledge")).status_code == 404

    async with factory() as db:
        actions = (await db.scalars(select(AuditLog.action).where(AuditLog.resource == f"/care-alerts/{alert['id']}"))).all()
        ack = await db.scalar(select(CareAlertRecipient).where(CareAlertRecipient.recipient_id == world["doctor"].id))
    assert {"care_alert.created", "care_alert.delivered", "care_alert.acknowledged"} <= set(actions)
    assert ack.acknowledged_at is not None
    async with factory() as db:
        metadata = (await db.scalars(select(AuditLog.metadata_json).where(AuditLog.action.like("care_alert.%")))).all()
    assert all(set(json.loads(m)) <= {"alert_id", "mother_id", "alert_type", "source", "recipients", "recipient_id",
                                      "recipient_role", "trigger_count"} for m in metadata)


async def test_api_sound_preference_is_saved_per_user(world, client):
    http, current = client
    current["user"] = world["doctor"]
    assert (await http.get(f"{BASE}/preferences")).json() == {"sound_enabled": True}
    assert (await http.put(f"{BASE}/preferences", json={"sound_enabled": False})).json() == {"sound_enabled": False}
    assert (await http.get(BASE)).json()["sound_enabled"] is False
    current["user"] = world["emergency_cg"]
    assert (await http.get(f"{BASE}/preferences")).json() == {"sound_enabled": True}


async def test_admin_cannot_use_care_alert_routes(factory, client):
    http, current = client
    async with factory() as db:
        admin = await _user(db, UserRole.ADMIN, "Admin One")
        await db.commit()
    current["user"] = admin
    assert (await http.get(BASE)).status_code == 403
