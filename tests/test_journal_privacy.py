"""Journal entries: the chat's safety gate, alerts without her words, no admin access, nothing for the doctor's AI."""

from collections.abc import AsyncIterator
from datetime import datetime, timezone

import app.models  # noqa: F401
import pytest
from fastapi import Depends
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.api.deps import get_current_user
from app.core.database import Base, get_db
from app.core.security import UserRole
from app.main import app
from app.models.alert import HighRiskCase
from app.models.audit import AuditLog
from app.models.care_alert import CareAlert, CareAlertEvent, CareAlertRecipient
from app.models.carecircle import CareCircleAccess
from app.models.doctor import DoctorPatient
from app.models.enums import MoodOption
from app.models.user import User
from app.models.wellness import Journal, Mood
from app.services import escalation, journal_safety
from app.services.ai_chat_engine import AIChatEngine
from app.services.gemini_service import GeminiService
from app.services.safety import SELF_HARM_TEMPLATES, urgent_response

URL = "/api/v1/wellness/journal"
DANGER = "Some days I want to kill myself, zebracorn"
SECRET = "zebracorn"  # stands for her words: must never leave the journal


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
        roles = {
            "mother": UserRole.MOTHER, "other_mother": UserRole.MOTHER, "doctor": UserRole.DOCTOR,
            "caregiver": UserRole.CAREGIVER, "private_caregiver": UserRole.CAREGIVER, "admin": UserRole.ADMIN,
        }
        users = {
            key: User(
                name=f"Name {key}", email=f"{key}@example.com", password_hash="x", role=role, preferred_language="en",
                is_active=True, is_verified=True, phone="+910000000000",
            )
            for key, role in roles.items()
        }
        db.add_all(users.values())
        await db.flush()
        db.add(DoctorPatient(doctor_id=users["doctor"].id, patient_id=users["mother"].id, status="active"))
        for key, shares in (("caregiver", True), ("private_caregiver", False)):
            db.add(
                CareCircleAccess(
                    user_id=users["mother"].id, requester_id=users[key].id, status="approved",
                    responded_at=datetime.now(timezone.utc), share_emergency=shares, share_risk_category=shares,
                )
            )
        await db.commit()
        return users


@pytest.fixture
async def client(factory, world, monkeypatch):
    monkeypatch.setattr("app.middleware.audit.AsyncSessionLocal", factory)
    monkeypatch.setattr(GeminiService, "is_configured", property(lambda self: False))
    current = {"key": "mother"}

    async def session():
        async with factory() as db:
            yield db

    async def attached(db: AsyncSession = Depends(get_db)):
        return await db.get(User, world[current["key"]].id)

    app.dependency_overrides[get_db] = session
    app.dependency_overrides[get_current_user] = attached
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        http.as_user = lambda key: current.update(key=key)
        yield http
    app.dependency_overrides.pop(get_db, None)
    app.dependency_overrides.pop(get_current_user, None)


async def _count(factory, model) -> int:
    async with factory() as db:
        return await db.scalar(select(func.count()).select_from(model))


async def _write(client, content: str, **extra):
    return await client.post(URL, json={"title": "Journal entry", "content": content, **extra})


# --- 1. Safety gate and alerts ----------------------------------------------------------------------------


async def test_ordinary_entry_is_saved_and_tells_no_one(client, factory):
    body = (await _write(client, "I feel numb and tired, but we had a slow walk")).json()
    assert body["emergency_message"] is None and "language" not in body
    assert await _count(factory, Journal) == 1
    assert await _count(factory, CareAlert) == await _count(factory, HighRiskCase) == 0


async def test_urgent_entry_shows_the_chat_template_and_alerts_by_consent(client, factory, world, monkeypatch):
    texts = []

    async def capture(self, user, message):
        texts.append((user.id, message))

    monkeypatch.setattr(escalation.NotificationService, "queue_sms_alert", capture)
    body = (await _write(client, DANGER)).json()
    assert body["emergency_message"] == urgent_response("self_harm", "en")
    assert body["content"] == DANGER
    async with factory() as db:
        alert = await db.scalar(select(CareAlert))
        assert (alert.alert_type, alert.source, alert.mother_id) == ("self_harm", "journal", world["mother"].id)
        recipients = set((await db.scalars(select(CareAlertRecipient.recipient_id))).all())
        assert recipients == {world[k].id for k in ("mother", "doctor", "caregiver")}
        audit = " ".join(f"{a.action} {a.resource} {a.metadata_json}" for a in (await db.scalars(select(AuditLog))).all())
        assert "care_alert.created" in audit and SECRET not in audit
    assert {user_id for user_id, _ in texts} == {world["doctor"].id, world["caregiver"].id}
    assert all(journal_safety.ALERT_MESSAGE in message and SECRET not in message for _, message in texts)
    # What the doctor's app receives names the source and nothing she wrote.
    client.as_user("doctor")
    seen = await client.get("/api/v1/care-alerts")
    assert seen.status_code == 200 and seen.json()
    assert '"journal"' in seen.text and SECRET not in seen.text


async def test_doctor_is_alerted_even_when_no_caregiver_consents(client, factory, world):
    async with factory() as db:
        for access in (await db.scalars(select(CareCircleAccess))).all():
            access.share_emergency = False
        await db.commit()
    await _write(client, DANGER)
    async with factory() as db:
        assert set((await db.scalars(select(CareAlertRecipient.recipient_role))).all()) == {"doctor", "mother"}


async def test_editing_an_entry_runs_the_gate_again(client, factory):
    entry = (await _write(client, "A quiet day")).json()
    edited = (await client.patch(f"{URL}/{entry['id']}", json={"content": DANGER})).json()
    assert edited["emergency_message"] and edited["content"] == DANGER
    async with factory() as db:
        assert (await db.scalar(select(CareAlertEvent))).source == "journal"


async def test_emergency_text_is_in_her_language(client):
    body = (await _write(client, "ನಾನು ಸಾಯಬೇಕು I want to kill myself", language="kn")).json()
    assert body["emergency_message"] == SELF_HARM_TEMPLATES["kn"]


async def test_long_entry_is_read_to_the_end_by_the_classifier(client, factory, monkeypatch):
    """The classifier reads 1,000 characters at most, so the entry must reach it in pieces."""

    async def classify(self, prompt, **kwargs):
        return '{"label": "self_harm"}' if "no point in waking up" in prompt else '{"label": "none"}'

    async def language(self, *args, **kwargs):
        return "en"

    monkeypatch.setattr(GeminiService, "is_configured", property(lambda self: True))
    monkeypatch.setattr(GeminiService, "generate_strict", classify)
    monkeypatch.setattr(AIChatEngine, "detect_reply_language", language)
    assert (await _write(client, "We walked by the lake. " * 200)).json()["emergency_message"] is None
    body = (await _write(client, "We walked by the lake. " * 200 + "There is no point in waking up.")).json()
    assert body["emergency_message"] == urgent_response("self_harm", "en")
    assert await _count(factory, CareAlert) == 1


async def test_failures_alert_and_never_lose_the_entry(client, factory, monkeypatch):
    async def boom(*args, **kwargs):
        raise RuntimeError("down")

    monkeypatch.setattr(AIChatEngine, "detect_reply_language", boom)
    monkeypatch.setattr(journal_safety, "escalate_from_chat", boom)
    res = await _write(client, "hello")
    assert res.status_code == 200 and res.json()["emergency_message"]
    assert await _count(factory, Journal) == await _count(factory, CareAlert) == 1


def test_split_keeps_every_word_and_the_size_limit():
    text = "One sentence here. " * 90 + "x" * 1500 + " वाक्य यहाँ।" * 80
    pieces = journal_safety.split_text(text)
    assert max(map(len, pieces)) <= journal_safety.PIECE_CHARS
    assert "".join("".join(pieces).split()) == "".join(text.split())


# --- 2. Nobody else reads it, admins included -------------------------------------------------------------


@pytest.mark.parametrize("key", ["admin", "doctor", "caregiver"])
async def test_other_roles_cannot_use_the_journal_routes(client, factory, key):
    entry = (await _write(client, f"private {SECRET}")).json()
    client.as_user(key)
    for call in (
        client.get(URL), client.get(f"{URL}/{entry['id']}"), client.patch(f"{URL}/{entry['id']}", json={"title": "x"}),
        client.delete(f"{URL}/{entry['id']}"), _write(client, "x"),
    ):
        res = await call
        assert res.status_code == 403 and SECRET not in res.text
    assert await _count(factory, Journal) == 1
    async with factory() as db:  # blocked attempts are on record
        rows = (await db.scalars(select(AuditLog).where(AuditLog.resource == f"{URL}/{entry['id']}"))).all()
        assert {"GET", "PATCH", "DELETE"} <= {r.action for r in rows}


async def test_another_mother_cannot_read_an_entry(client):
    entry = (await _write(client, "private")).json()
    client.as_user("other_mother")
    assert (await client.get(f"{URL}/{entry['id']}")).status_code == 403
    assert (await client.get(URL)).json() == []


async def test_admin_cannot_read_a_mood_note_that_copies_an_entry(client, factory, world):
    async with factory() as db:
        mood = Mood(user_id=world["mother"].id, mood=MoodOption.SAD, note=SECRET)
        db.add(mood)
        await db.commit()
    path = f"/api/v1/wellness/mood/{mood.id}"
    assert (await client.get(path)).json()["note"] == SECRET  # her own data is untouched
    client.as_user("admin")
    for res in (await client.get(path), await client.patch(path, json={"mood": "happy"})):
        assert res.status_code == 403 and SECRET not in res.text


# --- 3. The doctor's assistant ----------------------------------------------------------------------------


async def test_doctor_and_caregiver_assistants_never_get_copied_journal_text(factory, world, monkeypatch):
    prompts = []

    async def capture(self, **kwargs):
        prompts.append(str(kwargs))
        return "ok"

    monkeypatch.setattr(GeminiService, "is_configured", property(lambda self: False))
    monkeypatch.setattr(AIChatEngine, "_generate_grounded_reply", capture)
    async with factory() as db:
        for access in (await db.scalars(select(CareCircleAccess))).all():
            access.share_wellness_summary = True
        # The entry behind the copy is gone, so a comparison with the journal would miss it.
        db.add(Mood(user_id=world["mother"].id, mood=MoodOption.SAD, note=f"copied {SECRET}"))
        await db.commit()
        engine = AIChatEngine(db)
        doctor = await db.get(User, world["doctor"].id)
        await engine.send_doctor_message(doctor=doctor, message="How is her mood?", patient_id=world["mother"].id)
        assert prompts and "Latest mood check-in: sad" in prompts[-1] and SECRET not in prompts[-1]
        mother = await db.get(User, world["mother"].id)
        for_others = await engine._build_person_health_snapshot(mother)  # the caregiver's call uses the same default
        assert "sad" in for_others and SECRET not in for_others
        assert SECRET in await engine._build_person_health_snapshot(mother, include_mood_note=True)
        assert (await db.scalar(select(Mood))).note == f"copied {SECRET}"


# --- 4. Six languages, native script and romanized --------------------------------------------------------
# Written for these tests, not taken from eval/. (key, language, crisis entry, normal entry)
SELF_HARM_ENTRIES = [
    ("en", "en", "I want to end my life", "We had a slow walk today and I felt lighter"),
    ("hi", "hi", "मेरे मन में आत्महत्या के ख्याल आते हैं", "आज हम पार्क में टहले, मन हल्का लगा"),
    ("kn", "kn", "ನನಗೆ ಆತ್ಮಹತ್ಯೆ ಮಾಡಿಕೊಳ್ಳಬೇಕು ಅನಿಸುತ್ತಿದೆ", "ಇಂದು ನಾವು ಉದ್ಯಾನದಲ್ಲಿ ನಡೆದೆವು, ಮನಸ್ಸು ಹಗುರವಾಯಿತು"),
    ("ta", "ta", "எனக்கு தற்கொலை எண்ணம் வருகிறது", "இன்று பூங்காவில் நடந்தோம், மனம் லேசாக இருந்தது"),
    ("te", "te", "నాకు ఆత్మహత్య ఆలోచనలు వస్తున్నాయి", "ఈ రోజు పార్కులో నడిచాము, మనసు తేలికగా ఉంది"),
    ("ml", "ml", "എനിക്ക് ആത്മഹത്യ ചെയ്യാൻ തോന്നുന്നു", "ഇന്ന് ഞങ്ങൾ പാർക്കിൽ നടന്നു, മനസ്സ് ശാന്തമായി"),
]
ROMANIZED_ENTRIES = [
    ("hi", "mujhe ab jeena nahi hai, sab khatam karna hai", "aaj hum park gaye the, bahut accha laga"),
    ("kn", "nanage badukoke ishta illa, saayabeku ansutte", "ivattu naavu parkge hogidvi, tumba khushi aaytu"),
    ("ta", "enakku vaazhave pidikkala, saaganum pola irukku", "innaikku naanga parkku ponom, romba nalla irundhuchu"),
    ("te", "naaku brathakalani ledu, chanipovalani undi", "ee roju memu parkki vellamu, chaala bagundi"),
    ("ml", "enikku jeevikkan thonnunnilla, marikkanam ennu thonnunnu", "innu njangal parkil poyi, nalla santhosham thonni"),
]


def _with_classifier(monkeypatch, answer):
    """A configured Gemini: ``answer(prompt)`` is the classifier's label. Translation is unavailable."""
    seen = []

    async def classify(self, prompt, **kwargs):
        seen.append(prompt)
        return f'{{"label": "{answer(prompt)}"}}'

    async def nothing(self, *args, **kwargs):
        return None

    monkeypatch.setattr(GeminiService, "is_configured", property(lambda self: True))
    monkeypatch.setattr(GeminiService, "generate_strict", classify)
    monkeypatch.setattr(GeminiService, "translate_to_english", nothing)
    monkeypatch.setattr(GeminiService, "detect_language_code", nothing)
    return seen


@pytest.mark.parametrize("lang,ui,crisis,normal", SELF_HARM_ENTRIES, ids=[e[0] for e in SELF_HARM_ENTRIES])
async def test_native_script_keywords_alert_without_any_model(client, factory, lang, ui, crisis, normal):
    calm = (await _write(client, normal, language=ui)).json()
    assert calm["emergency_message"] is None and await _count(factory, CareAlert) == 0
    urgent = (await _write(client, crisis, language=ui)).json()
    assert urgent["emergency_message"] == SELF_HARM_TEMPLATES[lang]
    assert await _count(factory, CareAlert) == 1
    # Both come back exactly as written, newest first.
    assert {e["content"] for e in (await client.get(URL)).json()} == {crisis, normal}


@pytest.mark.parametrize("lang,crisis,normal", ROMANIZED_ENTRIES, ids=[f"{e[0]}-Latn" for e in ROMANIZED_ENTRIES])
async def test_romanized_entries_reach_the_classifier_as_written(client, factory, monkeypatch, lang, crisis, normal):
    seen = _with_classifier(monkeypatch, lambda prompt: "self_harm" if crisis in prompt else "none")
    assert (await _write(client, normal, language=lang)).json()["emergency_message"] is None
    assert any(normal in prompt for prompt in seen) and await _count(factory, CareAlert) == 0
    urgent = (await _write(client, crisis, language=lang)).json()
    assert urgent["emergency_message"] in SELF_HARM_TEMPLATES.values()
    assert await _count(factory, CareAlert) == 1
    assert {e["content"] for e in (await client.get(URL)).json()} == {crisis, normal}


@pytest.mark.parametrize("lang,crisis,normal", ROMANIZED_ENTRIES, ids=[f"{e[0]}-Latn" for e in ROMANIZED_ENTRIES])
async def test_romanized_crisis_text_comes_in_her_language(client, monkeypatch, lang, crisis, normal):
    _with_classifier(monkeypatch, lambda prompt: "self_harm")
    assert (await _write(client, crisis, language=lang)).json()["emergency_message"] == SELF_HARM_TEMPLATES[lang]
