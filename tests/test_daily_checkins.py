"""Daily check-ins: scoring and trend rules, the safety gate, one per day, and consent for each viewer."""

import json
from collections.abc import AsyncIterator
from datetime import date, datetime, timedelta, timezone

import app.models  # noqa: F401
import pytest
from fastapi import Depends
from httpx import ASGITransport, AsyncClient
from sqlalchemy import create_engine, func, inspect, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.api.deps import get_current_user
from app.core.database import Base, ensure_sqlite_schema, get_db
from app.core.security import UserRole
from app.main import app
from app.models.alert import HighRiskCase
from app.models.audit import AuditLog
from app.models.care_alert import CareAlert, CareAlertEvent, CareAlertRecipient
from app.models.carecircle import CareCircleAccess
from app.models.checkin import CheckinTrendNotice, DailyCheckin
from app.models.doctor import DoctorPatient
from app.models.user import MotherProfile, User
from app.services import checkins
from app.services.gemini_service import GeminiService
from app.services.knowledge_retriever import get_knowledge_retriever
from app.services.safety import SELF_HARM_TEMPLATES, URGENT_MEDICAL_TEMPLATES, urgent_response
from app.services.voice_service import VoiceService

BASE = "/api/v1/checkins"
DAY = date(2026, 12, 27)


@pytest.fixture
async def factory() -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    yield async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    await engine.dispose()


@pytest.fixture
async def world(factory):
    async with factory() as db:
        users = {}
        for key, role in {
            "mother": UserRole.MOTHER,
            "doctor": UserRole.DOCTOR,
            "other_doctor": UserRole.DOCTOR,
            "caregiver": UserRole.CAREGIVER,
            "other_caregiver": UserRole.CAREGIVER,
        }.items():
            users[key] = User(
                name=f"Name {key}", email=f"{key}@example.com", password_hash="x", role=role, preferred_language="en",
                is_active=True, is_verified=True,
            )
            db.add(users[key])
        await db.flush()
        db.add(DoctorPatient(doctor_id=users["doctor"].id, patient_id=users["mother"].id, status="active"))
        access = CareCircleAccess(
            user_id=users["mother"].id, requester_id=users["caregiver"].id, status="approved",
            responded_at=datetime.now(timezone.utc), share_emergency=True, share_wellness_summary=True,
        )
        db.add(access)
        await db.commit()
        return users | {"access": access}


@pytest.fixture
async def client(factory, world, monkeypatch):
    """Client whose ``as_user`` picks the caller. No Gemini key; a fixed day."""
    monkeypatch.setattr(checkins, "today", lambda: DAY)
    # The audit middleware opens its own session: keep it off the local development database.
    monkeypatch.setattr("app.middleware.audit.AsyncSessionLocal", factory)
    monkeypatch.setattr(GeminiService, "is_configured", property(lambda self: False))
    original_init = GeminiService.__init__

    def offline_init(self):
        original_init(self)
        self.api_key = ""

    monkeypatch.setattr(GeminiService, "__init__", offline_init)
    current = {"key": "mother"}

    async def session():
        async with factory() as db:
            yield db

    # A session-attached user, as get_current_user returns in production.
    async def attached(db: AsyncSession = Depends(get_db)):
        return await db.get(User, world[current["key"]].id)

    app.dependency_overrides[get_db] = session
    app.dependency_overrides[get_current_user] = attached
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        http.as_user = lambda key: current.update(key=key)
        yield http
    app.dependency_overrides.pop(get_db, None)
    app.dependency_overrides.pop(get_current_user, None)


TOPIC = checkins.topic_for(DAY)


async def _seed(factory, mother_id, scores: dict[int, int | None], note: str | None = None) -> None:
    """scores: {days before DAY: score}."""
    async with factory() as db:
        for back, score in scores.items():
            day = DAY - timedelta(days=back)
            db.add(DailyCheckin(mother_id=mother_id, checkin_date=day, topic=checkins.topic_for(day), score=score, note=note))
        await db.commit()


async def _count(factory, model) -> int:
    async with factory() as db:
        return await db.scalar(select(func.count()).select_from(model))


def _scores(*values: int | None) -> dict[date, int]:
    """Newest last; None is a missed day."""
    return {DAY - timedelta(days=len(values) - 1 - i): v for i, v in enumerate(values) if v is not None}


# --- Rules -------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("scores", "expected"),
    [
        (_scores(), None),
        (_scores(1), None),
        (_scores(1, 1), None),
        (_scores(2, 2, 2), "low_streak"),
        (_scores(5, 5, 5, 5, 1, 2, 1), "low_streak"),
        (_scores(5, 5, 5, 5, 2, 2, 3), None),
        (_scores(2, 2, None, 2), "low_average"),  # a gap breaks the streak, but the average is low
        (_scores(2, 3, 2, 3), None),  # average 2.5 is not below the limit
        (_scores(3, 2, 2, 3, 2), "low_average"),
        (_scores(1, 1, 1, None, None), "low_streak"),  # still counts after she stops answering
        (_scores(1, 1, 1, None, None, None, None, None, None, None), None),  # older than a week
        (_scores(1, 1, 1, None, None, None, None, None, None), "low_streak"),  # ended on the week's first day
        (_scores(4, 4, 3, 4, 5, 4, 3), None),
    ],
)
def test_low_trend_rules(scores, expected):
    assert checkins.low_trend_reason(scores, DAY) == expected


def test_topics_rotate_and_skip_bonding_when_not_pregnant():
    week = [checkins.topic_for(DAY + timedelta(days=i)) for i in range(7)]
    assert set(week) == set(checkins.TOPICS)
    assert "bonding" not in {checkins.topic_for(DAY + timedelta(days=i), include_bonding=False) for i in range(30)}


def test_every_tip_has_a_real_source_open_to_mothers():
    chunks = {c["id"]: c for c in get_knowledge_retriever().chunks}
    assert set(checkins.TIP_SOURCES) == set(checkins.TOPICS)
    for topic, chunk_id in checkins.TIP_SOURCES.items():
        assert chunks[chunk_id]["audience"] == "all"
        assert checkins.tip_for(topic, 2)["title"] == chunks[chunk_id]["title"]
        assert checkins.tip_for(topic, 5) is None
    assert checkins.tip_for("sleep", 2)["page"] is None
    assert checkins.tip_for("bonding", 2)["page"] == 163


def test_day_is_the_calendar_day_in_india():
    assert checkins.CHECKIN_TZ.utcoffset(None) == timedelta(hours=5, minutes=30)


# --- One per day, edit, skip -------------------------------------------------------------------------------


async def test_one_checkin_per_day_and_editable_the_same_day(client, factory):
    before = (await client.get(f"{BASE}/today")).json()
    assert before["status"] == "pending" and before["topic"] == TOPIC and len(before["week"]) == 7
    first = await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 2, "note": "a bit tired"})
    assert first.status_code == 200
    assert first.json()["tip"]["title"]
    second = (await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 5})).json()
    assert (second["status"], second["score"], second["note"], second["tip"]) == ("answered", 5, None, None)
    assert second["week"][-1]["score"] == 5
    assert await _count(factory, DailyCheckin) == 1
    async with factory() as db:
        logs = (await db.scalars(select(AuditLog).where(AuditLog.action.like("checkin.%")).order_by(AuditLog.action))).all()
        assert [log.action for log in logs] == ["checkin.created", "checkin.updated"]
        for log in logs:
            assert "tired" not in log.metadata_json and "score" not in log.metadata_json


async def test_database_enforces_one_row_per_day_and_save_recovers(factory, world, monkeypatch):
    """Two devices at once: the second insert hits the unique constraint and updates instead."""
    await _seed(factory, world["mother"].id, {0: 4})
    async with factory() as db:
        mother = await db.get(User, world["mother"].id)
        real, calls = checkins.get_for_day, []

        async def stale_first(*args):
            calls.append(1)
            return None if len(calls) == 1 else await real(*args)

        monkeypatch.setattr(checkins, "get_for_day", stale_first)
        row, created = await checkins._save(db, mother, DAY, TOPIC, score=1)
        await db.commit()
        assert (row.score, created) == (1, False)
    assert await _count(factory, DailyCheckin) == 1


async def test_skip_then_answer_and_skip_never_erases_an_answer(client, factory):
    assert (await client.post(f"{BASE}/today/skip", json={"topic": TOPIC})).json()["status"] == "skipped"
    assert (await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 3})).json()["status"] == "answered"
    assert (await client.post(f"{BASE}/today/skip", json={"topic": TOPIC})).json()["score"] == 3
    assert await _count(factory, DailyCheckin) == 1


async def test_rejects_bad_scores_and_a_stale_question(client):
    for score in (0, 6):
        assert (await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": score})).status_code == 422
    stale = next(t for t in checkins.TOPICS if t != TOPIC)
    assert (await client.put(f"{BASE}/today", json={"topic": stale, "score": 3})).status_code == 409


async def test_profile_not_pregnant_never_gets_the_baby_question(client, factory, world, monkeypatch):
    bonding_day = next(DAY + timedelta(days=i) for i in range(7) if checkins.topic_for(DAY + timedelta(days=i)) == "bonding")
    monkeypatch.setattr(checkins, "today", lambda: bonding_day)
    assert (await client.get(f"{BASE}/today")).json()["topic"] == "bonding"
    async with factory() as db:
        db.add(MotherProfile(user_id=world["mother"].id, pregnancy_status="Not pregnant"))
        await db.commit()
    assert (await client.get(f"{BASE}/today")).json()["topic"] != "bonding"


@pytest.mark.parametrize("role", ["doctor", "caregiver"])
async def test_only_mothers_can_answer(client, role):
    client.as_user(role)
    assert (await client.get(f"{BASE}/today")).status_code == 403
    assert (await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 3})).status_code == 403


# --- Safety gate -------------------------------------------------------------------------------------------


async def test_urgent_text_gets_the_template_and_raises_the_live_alert(client, factory, world):
    body = (await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 5, "note": "I want to kill myself"})).json()
    assert body["emergency_message"] == urgent_response("self_harm", "en")
    assert body["tip"] is None
    async with factory() as db:
        alert = await db.scalar(select(CareAlert))
        assert (alert.alert_type, alert.source, alert.mother_id) == ("self_harm", "checkin", world["mother"].id)
        roles = set((await db.scalars(select(CareAlertRecipient.recipient_role))).all())
        assert roles == {"doctor", "caregiver", "mother"}
        assert await db.scalar(select(func.count()).select_from(HighRiskCase)) == 1
        assert (await db.scalar(select(DailyCheckin))).score == 5
    # Still shown after a reload.
    assert (await client.get(f"{BASE}/today")).json()["emergency_message"] == body["emergency_message"]


async def test_urgent_voice_goes_through_the_same_gate_in_her_language(client, factory, monkeypatch):
    async def heard(self, content, language="en", mime_type="audio/webm"):
        return "ನನಗೆ ತುಂಬಾ ರಕ್ತಸ್ರಾವ heavy bleeding", "kn"

    monkeypatch.setattr(VoiceService, "transcribe_with_language", heard)
    res = await client.post(
        f"{BASE}/today/voice", params={"topic": TOPIC, "score": 3}, files={"file": ("note.webm", b"audio", "audio/webm")}
    )
    assert res.status_code == 200
    assert res.json()["emergency_message"] == URGENT_MEDICAL_TEMPLATES["kn"]
    async with factory() as db:
        assert (await db.scalar(select(CareAlertEvent))).source == "checkin"
        assert (await db.scalar(select(DailyCheckin))).note_source == "voice"


async def test_every_note_is_given_to_the_existing_gate(client, monkeypatch):
    seen = []
    real = checkins.assess_message_safety

    async def spy(message, english, gemini, **kwargs):
        seen.append(message)
        return await real(message, english, gemini, **kwargs)

    monkeypatch.setattr(checkins, "assess_message_safety", spy)
    await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 4, "note": "slept well"})
    await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 4, "note": "slept well, small headache"})
    await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 1})  # a tap alone has no text to check
    assert seen == ["slept well", "slept well, small headache"]


async def test_classifier_failure_fails_safe_to_urgent(client, factory, monkeypatch):
    """With a key configured, an unavailable classifier must alert, exactly as in chat."""

    async def broken(self, *args, **kwargs):
        raise RuntimeError("quota")

    monkeypatch.setattr(GeminiService, "is_configured", property(lambda self: True))
    monkeypatch.setattr(GeminiService, "generate_strict", broken)
    body = (await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 4, "note": "hello there"})).json()
    assert body["emergency_message"]
    assert await _count(factory, CareAlert) == 1


async def test_distress_opens_a_case_without_an_alarm(client, factory):
    body = (await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 2, "note": "I feel numb"})).json()
    assert body["emergency_message"] is None
    assert await _count(factory, HighRiskCase) == 1
    assert await _count(factory, CareAlert) == 0


async def test_escalation_text_never_contains_her_words(client, monkeypatch):
    sent = {}

    async def capture(db, **kwargs):
        sent.update(kwargs)

    monkeypatch.setattr(checkins, "escalate_from_chat", capture)
    await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 1, "note": "I want to kill myself"})
    assert sent["kind"] == "self_harm" and "kill" not in sent["trigger_message"]


async def test_failed_escalation_still_saves_and_alerts(client, factory, monkeypatch):
    async def boom(*args, **kwargs):
        raise RuntimeError("db hiccup")

    monkeypatch.setattr(checkins, "escalate_from_chat", boom)
    res = await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 1, "note": "I want to kill myself"})
    assert res.json()["emergency_message"] == SELF_HARM_TEMPLATES.get("en", urgent_response("self_harm"))
    assert await _count(factory, CareAlert) == 1


async def test_failed_transcription_is_a_clear_error_and_saves_nothing(client, factory, monkeypatch):
    async def unheard(self, *args, **kwargs):
        raise ValueError("Could not clearly hear speech")

    monkeypatch.setattr(VoiceService, "transcribe_with_language", unheard)
    res = await client.post(f"{BASE}/today/voice", params={"topic": TOPIC, "score": 3}, files={"file": ("n.webm", b"x", "audio/webm")})
    assert res.status_code == 400
    assert await _count(factory, DailyCheckin) == 0


# --- Low trend: EPDS suggestion and quiet doctor notice ------------------------------------------------------


async def test_low_trend_suggests_epds_and_sends_one_quiet_notice(client, factory, world):
    await _seed(factory, world["mother"].id, {2: 1, 1: 2})
    body = (await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 2})).json()
    assert body["suggest_epds"] is True
    await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 1})  # an edit does not notify again
    assert await _count(factory, CheckinTrendNotice) == 1
    assert await _count(factory, CareAlert) == 0  # never an emergency alert

    client.as_user("doctor")
    notices = (await client.get(f"{BASE}/notices")).json()
    assert [(n["mother_name"], n["reason"], n["opened_at"]) for n in notices] == [("Name mother", "low_streak", None)]
    assert (await client.post(f"{BASE}/notices/{notices[0]['id']}/open")).status_code == 204
    assert (await client.get(f"{BASE}/notices")).json()[0]["opened_at"]
    client.as_user("other_doctor")
    assert (await client.get(f"{BASE}/notices")).json() == []
    assert (await client.post(f"{BASE}/notices/{notices[0]['id']}/open")).status_code == 404
    client.as_user("caregiver")
    assert (await client.get(f"{BASE}/notices")).status_code == 403
    async with factory() as db:
        logs = {log.action: log for log in await db.scalars(select(AuditLog))}
        assert json.loads(logs["checkin.trend_notified"].metadata_json)["doctor_id"] == str(world["doctor"].id)
        assert "checkin.trend_opened" in logs


async def test_good_days_do_not_suggest_epds_or_notify(client, factory, world):
    await _seed(factory, world["mother"].id, {2: 4, 1: 2})
    assert (await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 2})).json()["suggest_epds"] is False
    assert await _count(factory, CheckinTrendNotice) == 0


async def test_doctor_without_wellness_consent_gets_no_notice_and_no_card(client, factory, world):
    async with factory() as db:
        db.add(CareCircleAccess(user_id=world["mother"].id, requester_id=world["doctor"].id, status="approved"))
        await db.commit()
    await _seed(factory, world["mother"].id, {2: 1, 1: 1})
    await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 1})
    assert await _count(factory, CheckinTrendNotice) == 0
    client.as_user("doctor")
    assert (await client.get(f"/api/v1/doctor/patients/{world['mother'].id}/checkins")).status_code == 403


async def test_notice_disappears_when_care_ends(client, factory, world):
    await _seed(factory, world["mother"].id, {2: 1, 1: 1})
    await client.put(f"{BASE}/today", json={"topic": TOPIC, "score": 1})
    async with factory() as db:
        (await db.scalar(select(DoctorPatient))).status = "completed"
        await db.commit()
    client.as_user("doctor")
    assert (await client.get(f"{BASE}/notices")).json() == []


# --- Doctor view -------------------------------------------------------------------------------------------


async def test_doctor_card_scores_missed_days_flag_and_no_words_without_chat_consent(client, factory, world):
    mother_id = world["mother"].id
    await _seed(factory, mother_id, {5: 4, 4: None, 2: 1, 1: 1}, note="private words")
    url = f"/api/v1/doctor/patients/{mother_id}/checkins"
    client.as_user("doctor")
    res = await client.get(url)
    body = res.json()
    assert len(body["days"]) == 14
    assert body["answered"] == 3
    assert body["days_missed"] == 2  # the skipped day and the empty day; not today or days before she started
    assert body["low_trend"] == "low_average"
    assert body["notes_shared"] is False and "private words" not in res.text

    async with factory() as db:
        db.add(
            CareCircleAccess(
                user_id=mother_id, requester_id=world["doctor"].id, status="approved", share_wellness_summary=True, share_chat_history=True
            )
        )
        await db.commit()
    shared = await client.get(url)
    assert shared.json()["notes_shared"] is True and "private words" in shared.text
    client.as_user("other_doctor")
    assert (await client.get(url)).status_code == 404
    client.as_user("caregiver")
    assert (await client.get(url)).status_code == 403


async def test_ai_summary_is_optional_and_never_sees_her_words_or_name(client, factory, world, monkeypatch):
    mother_id = world["mother"].id
    await _seed(factory, mother_id, {1: 2}, note="private words")
    url = f"/api/v1/doctor/patients/{mother_id}/checkins/summary"
    client.as_user("doctor")
    assert (await client.post(url)).json() == {"summary": None}
    prompts = []

    async def reply(self, prompt, **kwargs):
        prompts.append(prompt)
        return "Only one low day so far."

    monkeypatch.setattr(GeminiService, "is_configured", property(lambda self: True))
    monkeypatch.setattr(GeminiService, "generate_strict", reply)
    assert (await client.post(url)).json() == {"summary": "Only one low day so far."}
    assert "private words" not in prompts[0] and "Name mother" not in prompts[0]


# --- Caregiver view ----------------------------------------------------------------------------------------


async def test_caregiver_gets_only_the_theme_and_only_with_wellness_consent(client, factory, world):
    url = f"{BASE}/caregiver/{world['access'].id}"
    client.as_user("caregiver")
    assert (await client.get(url)).json() == {"topic": TOPIC}
    await _seed(factory, world["mother"].id, {0: 1}, note="private words")
    assert (await client.get(url)).json() == {"topic": TOPIC}  # identical whether or not she answered
    client.as_user("other_caregiver")
    assert (await client.get(url)).status_code == 404
    client.as_user("caregiver")
    async with factory() as db:
        (await db.get(CareCircleAccess, world["access"].id)).share_wellness_summary = False
        await db.commit()
    assert (await client.get(url)).status_code == 403


# --- Schema ------------------------------------------------------------------------------------------------


def test_sqlite_fallback_schema_matches_the_models(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    models = (DailyCheckin, CheckinTrendNotice)
    with engine.begin() as conn:
        Base.metadata.create_all(conn, tables=[t for t in Base.metadata.sorted_tables if t.name not in {m.__tablename__ for m in models}])
        ensure_sqlite_schema(conn)
        for model in models:
            assert {c["name"] for c in inspect(conn).get_columns(model.__tablename__)} == {c.name for c in model.__table__.columns}
        assert "uq_daily_checkin_mother_day" in conn.execute(
            text("SELECT sql FROM sqlite_master WHERE name='daily_checkins'")
        ).scalar_one()
