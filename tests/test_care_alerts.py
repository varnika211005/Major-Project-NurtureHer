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
from app.models.care_alert import CareAlert, CareAlertEvent, CareAlertRecipient
from app.models.carecircle import CareCircleAccess
from app.models.chat import ChatMessage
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


async def test_no_care_team_saves_unassigned_alert_for_mother_and_active_admins(factory):
    async with factory() as db:
        lonely = await _user(db, UserRole.MOTHER, "Mother Alone")
        admin = await _user(db, UserRole.ADMIN, "Admin One")
        disabled = await _user(db, UserRole.ADMIN, "Admin Disabled")
        disabled.is_active = False
        await _user(db, UserRole.DOCTOR, "Doctor Unrelated")
        await db.commit()
        alert = await care_alerts.raise_alert(db, mother=lonely, alert_type="self_harm", source="chat")
        assert alert.unassigned is True
        assert await _recipients(db) == {lonely.id: "mother", admin.id: "admin"}
        for user in (lonely, admin):
            (view,) = await care_alerts.list_for_user(db, user)
            assert view.unassigned is True and view.mother_name == "Mother Alone"


async def test_admin_never_sees_alerts_for_mothers_with_a_care_team(factory, world):
    async with factory() as db:
        admin = await _user(db, UserRole.ADMIN, "Admin One")
        lonely = await _user(db, UserRole.MOTHER, "Mother Alone")
        await db.commit()
        mother = await db.get(User, world["mother"].id)
        alert = await care_alerts.raise_alert(db, mother=mother, alert_type="self_harm", source="chat")
        assert alert.unassigned is False and admin.id not in await _recipients(db)
        assert await care_alerts.list_for_user(db, admin) == []

        # Once an unassigned mother gets a doctor, the admin loses access to her earlier alert at once.
        lonely_alert = await care_alerts.raise_alert(db, mother=lonely, alert_type="self_harm", source="chat")
        assert len(await care_alerts.list_for_user(db, admin)) == 1
        db.add(DoctorPatient(doctor_id=world["doctor"].id, patient_id=lonely.id, status="active"))
        await db.commit()
        assert await care_alerts.list_for_user(db, admin) == []
        assert await care_alerts.mark_opened(db, admin, lonely_alert.id) is False
        assert await care_alerts.acknowledge(db, admin, lonely_alert.id) is False
        # The next trigger goes to the doctor and is no longer unassigned.
        again = await care_alerts.raise_alert(db, mother=lonely, alert_type="self_harm", source="chat")
        assert again.id == lonely_alert.id and again.unassigned is False
        assert world["doctor"].id in await _recipients(db)
        assert await care_alerts.list_for_user(db, admin) == []


async def test_caregiver_without_emergency_consent_leaves_alert_unassigned(factory, world):
    async with factory() as db:
        lonely = await _user(db, UserRole.MOTHER, "Mother Alone")
        db.add(CareCircleAccess(user_id=lonely.id, requester_id=world["no_consent_cg"].id, status="approved"))
        await db.commit()
        alert = await care_alerts.raise_alert(db, mother=lonely, alert_type="urgent_medical", source="chat")
        assert alert.unassigned is True
        assert world["no_consent_cg"].id not in await _recipients(db)


async def test_every_emergency_message_is_saved_and_linked_without_its_text(factory, world, monkeypatch):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        engine = _offline_engine(db, monkeypatch)
        for _ in range(3):
            await engine.send_mother_message(user=mother, message="I have heavy bleeding", language="en")
        events = (await db.scalars(select(CareAlertEvent))).all()
        messages = (await db.scalars(select(ChatMessage.id))).all()
        assert len(events) == 3 and {e.chat_message_id for e in events} == set(messages)
        assert {c.name for c in CareAlertEvent.__table__.columns} == {
            "id", "alert_id", "source", "chat_message_id", "created_at", "updated_at", "deleted_at",
        }
        (view,) = await care_alerts.list_for_user(db, world["doctor"])
        assert [e.source for e in view.events] == ["chat"] * 3


async def test_api_logs_every_opening_per_person(factory, world, client):
    http, current = client
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        alert = await care_alerts.raise_alert(db, mother=mother, alert_type="self_harm", source="chat")
    for person, times in (("doctor", 2), ("emergency_cg", 1), ("mother", 1)):
        current["user"] = world[person]
        assert (await http.get(BASE)).json()["alerts"][0]["opened_at"] is None
        for _ in range(times):
            assert (await http.post(f"{BASE}/{alert.id}/open")).status_code == 204
        body = (await http.get(BASE)).json()
        assert body["alerts"][0]["opened_at"] is not None
        assert body["unread_count"] == 1  # opening is not acknowledging
    for person in ("other_doctor", "no_consent_cg"):
        current["user"] = world[person]
        assert (await http.post(f"{BASE}/{alert.id}/open")).status_code == 404
    async with factory() as db:
        openers = (await db.scalars(select(AuditLog.user_id).where(AuditLog.action == "care_alert.opened"))).all()
        assert sorted(openers, key=str) == sorted(
            [world["doctor"].id, world["doctor"].id, world["emergency_cg"].id, world["mother"].id], key=str
        )
        # A new trigger is a new notification: it is unopened again.
        mother = await db.get(User, world["mother"].id)
        await care_alerts.raise_alert(db, mother=mother, alert_type="self_harm", source="chat")
        (view,) = await care_alerts.list_for_user(db, world["doctor"])
        assert view.opened_at is None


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
        "mother_name", "recipient_role", "unassigned", "delivered_at", "opened_at", "acknowledged_at", "events",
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


async def test_admin_alert_list_is_empty_when_mother_has_a_care_team(factory, world, client):
    http, current = client
    async with factory() as db:
        admin = await _user(db, UserRole.ADMIN, "Admin One")
        await db.commit()
        mother = await db.get(User, world["mother"].id)
        await care_alerts.raise_alert(db, mother=mother, alert_type="self_harm", source="chat")
    current["user"] = admin
    response = await http.get(BASE)
    assert response.status_code == 200 and response.json()["alerts"] == []


# --- Real-time alerts: every trigger alerts, SSE push ---------------------------------------------------

async def _notified(db: AsyncSession) -> list[tuple[str, int]]:
    rows = (await db.scalars(select(AuditLog.metadata_json).where(AuditLog.action == "care_alert.notified"))).all()
    return [(json.loads(m)["recipient_id"], int(json.loads(m)["trigger_count"])) for m in rows]


async def test_every_urgent_message_alerts_each_eligible_recipient_every_time(factory, world, monkeypatch):
    eligible = {world["doctor"].id, world["emergency_cg"].id, world["wellness_cg"].id, world["mother"].id}
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        engine = _offline_engine(db, monkeypatch)
        for n in (1, 2, 3):
            await engine.send_mother_message(user=mother, message="I have heavy bleeding", language="en")
            # Each trigger notifies every eligible recipient again...
            got = await _notified(db)
            assert {rid for rid, count in got if count == n} == {str(r) for r in eligible}
            # ...and re-arms the pop-up even after everyone acknowledged the previous one.
            for rid in eligible:
                user = await db.get(User, rid)
                views = await care_alerts.list_for_user(db, user)
                assert len(views) == 1 and views[0].acknowledged_at is None and views[0].trigger_count == n
                assert await care_alerts.acknowledge(db, user, views[0].id)
        alerts = (await db.scalars(select(CareAlert))).all()
    # Kept under one case for the record.
    assert len(alerts) == 1 and alerts[0].trigger_count == 3
    assert len(await _notified_after(factory)) == 3 * len(eligible)


async def _notified_after(factory) -> list:
    async with factory() as db:
        return await _notified(db)


async def test_high_risk_epds_alerts_every_time(factory, world):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        doctor = await db.get(User, world["doctor"].id)
        for n in (1, 2):
            await PPDService(db).assess(mother, PPDAssessmentRequest(answers=[2, 2, 2, 2, 2, 2, 2, 0, 0, 0]))
            views = await care_alerts.list_for_user(db, doctor)
            assert views[0].trigger_count == n and views[0].acknowledged_at is None
            await care_alerts.acknowledge(db, doctor, views[0].id)


async def test_caregiver_without_consent_gets_no_delivery(factory, world):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        for _ in range(2):
            await care_alerts.raise_alert(db, mother=mother, alert_type="urgent_medical", source="chat")
        notified = {rid for rid, _ in await _notified(db)}
        for key in ("no_consent_cg", "pending_cg", "other_doctor"):
            assert str(world[key].id) not in notified
            assert await care_alerts.list_for_user(db, await db.get(User, world[key].id)) == []


async def test_revoking_consent_stops_delivery_on_the_same_case(factory, world):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        caregiver = await db.get(User, world["emergency_cg"].id)
        await care_alerts.raise_alert(db, mother=mother, alert_type="urgent_medical", source="chat")
        access = await db.scalar(select(CareCircleAccess).where(CareCircleAccess.requester_id == caregiver.id))
        access.status, access.revoked_at = "revoked", datetime.now(timezone.utc)
        await db.commit()
        await care_alerts.raise_alert(db, mother=mother, alert_type="urgent_medical", source="chat")
        assert (str(caregiver.id), 2) not in await _notified(db)
        assert (str(world["doctor"].id), 2) in await _notified(db)
        assert await care_alerts.list_for_user(db, caregiver) == []


async def test_caregiver_who_gains_consent_is_alerted_from_then_on(factory, world):
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        caregiver = await db.get(User, world["no_consent_cg"].id)
        await care_alerts.raise_alert(db, mother=mother, alert_type="self_harm", source="chat")
        assert await care_alerts.list_for_user(db, caregiver) == []
        access = await db.scalar(select(CareCircleAccess).where(CareCircleAccess.requester_id == caregiver.id))
        access.share_emergency = True
        await db.commit()
        await care_alerts.raise_alert(db, mother=mother, alert_type="self_harm", source="chat")
        views = await care_alerts.list_for_user(db, caregiver)
        assert len(views) == 1 and views[0].recipient_role == "caregiver" and views[0].acknowledged_at is None
        assert (str(caregiver.id), 2) in await _notified(db)


async def test_raise_alert_wakes_only_the_recipients_streams(factory, world):
    from app.services.care_alert_stream import broker

    doctor_wake = broker.subscribe(world["doctor"].id)
    other_wake = broker.subscribe(world["other_doctor"].id)
    no_consent_wake = broker.subscribe(world["no_consent_cg"].id)
    try:
        async with factory() as db:
            mother = await db.get(User, world["mother"].id)
            await care_alerts.raise_alert(db, mother=mother, alert_type="self_harm", source="chat")
        assert doctor_wake.is_set()
        assert not other_wake.is_set() and not no_consent_wake.is_set()
    finally:
        broker.unsubscribe(world["doctor"].id, doctor_wake)
        broker.unsubscribe(world["other_doctor"].id, other_wake)
        broker.unsubscribe(world["no_consent_cg"].id, no_consent_wake)


async def test_event_stream_pushes_new_alert_within_seconds(factory, world):
    import asyncio

    from app.api.routes.care_alerts import alert_snapshot
    from app.services.care_alert_stream import event_stream

    doctor = world["doctor"]

    async def never() -> bool:
        return False

    stream = event_stream(doctor.id, alert_snapshot(doctor, factory), never, db_check_seconds=30, max_seconds=60)
    assert await stream.__anext__() == "retry: 3000\n\n"
    first = await stream.__anext__()
    assert '"alerts":[]' in first
    pending = asyncio.ensure_future(stream.__anext__())
    await asyncio.sleep(0.05)
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        await care_alerts.raise_alert(db, mother=mother, alert_type="urgent_medical", source="chat")
    # Woken by the broker, not the 30 s database re-check.
    frame = await asyncio.wait_for(pending, timeout=2)
    assert frame.startswith("event: alerts\ndata: ")
    body = json.loads(frame.split("data: ", 1)[1])
    assert body["alerts"][0]["mother_id"] == str(world["mother"].id) and body["alerts"][0]["trigger_count"] == 1
    await stream.aclose()


async def test_sse_route_delivers_to_the_right_user_only(factory, world, client, monkeypatch):
    from app.api.routes import care_alerts as routes
    from app.services.care_alert_stream import event_stream

    http, current = client
    real_snapshot = routes.alert_snapshot
    monkeypatch.setattr(routes, "alert_snapshot", lambda user: real_snapshot(user, factory))
    monkeypatch.setattr(
        routes, "event_stream", lambda uid, snap, disc: event_stream(uid, snap, disc, db_check_seconds=0.05, max_seconds=0.2)
    )
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        alert = await care_alerts.raise_alert(db, mother=mother, alert_type="self_harm", source="chat")

    current["user"] = world["doctor"]
    response = await http.get(f"{BASE}/stream")
    assert response.status_code == 200 and response.headers["content-type"].startswith("text/event-stream")
    assert str(alert.id) in response.text

    for key in ("other_doctor", "no_consent_cg", "pending_cg"):
        current["user"] = world[key]
        response = await http.get(f"{BASE}/stream")
        assert response.status_code == 200 and str(alert.id) not in response.text and '"alerts":[]' in response.text

    current["user"] = None
    assert (await http.get(f"{BASE}/stream")).status_code == 401
