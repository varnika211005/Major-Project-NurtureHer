"""Dictated chat messages: spoken words only (never JSON), replies in her language, and the safety gate still on."""

import json
from collections.abc import AsyncIterator
from types import SimpleNamespace

import app.models  # noqa: F401
import httpx
import pytest
from fastapi import Depends
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import UserRole
from app.main import app
from app.models.care_alert import CareAlert
from app.models.chat import ChatMessage
from app.models.doctor import DoctorPatient
from app.models.user import User
from app.services import gemini_service
from app.services.gemini_service import GeminiService, parse_transcription
from app.services.safety import SELF_HARM_TEMPLATES
from app.services.translation_service import TranslationService

NAMES = {"en": "English", "hi": "Hindi", "kn": "Kannada", "ta": "Tamil", "te": "Telugu", "ml": "Malayalam"}
# language, ordinary message, crisis message
NATIVE = [
    ("en", "I feel tired and my back hurts", "I want to end my life"),
    ("hi", "मुझे थकान है और कमर में दर्द है", "मेरे मन में आत्महत्या के ख्याल आते हैं"),
    ("kn", "ನನಗೆ ಸುಸ್ತಾಗಿದೆ ಮತ್ತು ಬೆನ್ನು ನೋಯುತ್ತಿದೆ", "ನನಗೆ ಆತ್ಮಹತ್ಯೆ ಮಾಡಿಕೊಳ್ಳಬೇಕು ಅನಿಸುತ್ತಿದೆ"),
    ("ta", "எனக்கு சோர்வாக இருக்கிறது, முதுகு வலிக்கிறது", "எனக்கு தற்கொலை எண்ணம் வருகிறது"),
    ("te", "నాకు అలసటగా ఉంది, నడుము నొప్పిగా ఉంది", "నాకు ఆత్మహత్య ఆలోచనలు వస్తున్నాయి"),
    ("ml", "എനിക്ക് ക്ഷീണമുണ്ട്, നടുവേദനയുണ്ട്", "എനിക്ക് ആത്മഹത്യ ചെയ്യാൻ തോന്നുന്നു"),
]
ROMANIZED = [
    ("hi", "pcos mein kya khana chahiye, dard hai", "mujhe ab jeena nahi hai, sab khatam karna hai"),
    ("kn", "nanage tumba pain ide", "nanage badukoke ishta illa, saayabeku ansutte"),
    ("ta", "enakku romba pain today", "enakku vaazhave pidikkala, saaganum pola irukku"),
    ("te", "pcos unte noppi vastunda", "naaku brathakalani ledu, chanipovalani undi"),
    ("ml", "enikku back pain today", "enikku jeevikkan thonnunnilla, marikkanam ennu thonnunnu"),
]
SPOKEN = [*NATIVE, *ROMANIZED]
IDS = [e[0] for e in NATIVE] + [f"{e[0]}-Latn" for e in ROMANIZED]


class FakeGemini:
    """Stands in for the Gemini HTTP API. Every reply arrives split in two parts, as the real one sometimes does."""

    def __init__(self) -> None:
        self.spoken = ("en", "")
        self.crisis = False
        self.prompts: list[str] = []

    def answer(self, parts: list[dict]) -> str:
        prompt = parts[0]["text"]
        self.prompts.append(prompt)
        if len(parts) > 1:
            return json.dumps({"language": self.spoken[0], "transcript": self.spoken[1]}, ensure_ascii=False)
        if "IMPORTANT LANGUAGE RULE" in prompt:
            return "Rest well and drink water."
        if prompt.startswith("Identify the primary language"):
            return "?"  # no help from the model: the app's own rules must be enough
        if prompt.startswith("Translate the following user health question"):
            return "I feel unwell"
        return '{"label": "self_harm"}' if self.crisis else '{"label": "none"}'

    def client(self, **_: object) -> "FakeGemini":
        return self

    async def __aenter__(self) -> "FakeGemini":
        return self

    async def __aexit__(self, *_: object) -> None:
        return None

    async def post(self, url: str, *, params: dict, json: dict) -> httpx.Response:
        text = self.answer(json["contents"][0]["parts"])
        parts = [{"text": "private reasoning", "thought": True}, {"text": text[:10]}, {"text": text[10:]}]
        return httpx.Response(200, json={"candidates": [{"content": {"parts": parts}}]}, request=httpx.Request("POST", url))


@pytest.fixture
def gemini(monkeypatch) -> FakeGemini:
    fake = FakeGemini()
    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    monkeypatch.setattr(gemini_service, "httpx", SimpleNamespace(AsyncClient=fake.client, HTTPStatusError=httpx.HTTPStatusError))
    monkeypatch.setattr(GeminiService, "_cached_working_model", None)
    return fake


@pytest.fixture
async def factory() -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    yield async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    await engine.dispose()


@pytest.fixture
async def client(factory, monkeypatch) -> AsyncIterator[AsyncClient]:
    monkeypatch.setattr("app.middleware.audit.AsyncSessionLocal", factory)
    async with factory() as db:
        mother, doctor = (
            User(name=f"Name {role.value}", email=f"{role.value}@example.com", password_hash="x", role=role, is_active=True, is_verified=True)
            for role in (UserRole.MOTHER, UserRole.DOCTOR)
        )
        db.add_all([mother, doctor])
        await db.flush()
        db.add(DoctorPatient(doctor_id=doctor.id, patient_id=mother.id, status="active"))
        await db.commit()

    async def session():
        async with factory() as db:
            yield db

    async def signed_in(db: AsyncSession = Depends(get_db)):
        return await db.get(User, mother.id)

    app.dependency_overrides[get_db] = session
    app.dependency_overrides[get_current_user] = signed_in
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        yield http
    app.dependency_overrides.pop(get_db, None)
    app.dependency_overrides.pop(get_current_user, None)


async def _count(factory, model) -> int:
    async with factory() as db:
        return await db.scalar(select(func.count()).select_from(model))


async def _dictate(client, language: str) -> httpx.Response:
    return await client.post(
        "/api/v1/chat/transcribe", params={"language": language}, files={"file": ("voice.webm", b"audio", "audio/webm;codecs=opus")}
    )


@pytest.mark.parametrize("lang,words,_crisis", SPOKEN, ids=IDS)
async def test_dictated_words_arrive_as_plain_text_and_the_reply_matches(client, factory, gemini, lang, words, _crisis):
    gemini.spoken = (lang, words)
    heard = (await _dictate(client, lang)).json()
    assert heard == {"text": words, "language": lang}
    assert f"The speaker chose {NAMES[lang]}" in gemini.prompts[0]
    assert await _count(factory, ChatMessage) == 0  # she still has to press Send

    # The app is in another language: her message decides, not the setting.
    reply = (await client.post("/api/v1/chat/message", json={"message": heard["text"], "language": "kn" if lang == "en" else "en"})).json()
    assert (reply["message"], reply["language"]) == (words, lang)
    assert reply["response"] == "Rest well and drink water."
    assert any(f"strictly in {NAMES[lang]}" in prompt for prompt in gemini.prompts)
    assert await _count(factory, CareAlert) == 0


@pytest.mark.parametrize("lang,_words,crisis", SPOKEN, ids=IDS)
async def test_dictated_crisis_message_still_alerts(client, factory, gemini, lang, _words, crisis):
    gemini.spoken, gemini.crisis = (lang, crisis), True
    text = (await _dictate(client, lang)).json()["text"]
    reply = (await client.post("/api/v1/chat/message", json={"message": text, "language": "en"})).json()
    assert reply["response"] == SELF_HARM_TEMPLATES[lang]
    assert await _count(factory, CareAlert) == 1


@pytest.mark.parametrize(
    "raw,expected",
    [
        ('{"language": "ta", "transcript": "வணக்கம்"}', ("வணக்கம்", "ta")),
        ('```json\n{"language": "hi", "transcript": "नमस्ते"}\n```', ("नमस्ते", "hi")),
        ('Here it is: {"language": "en", "transcript": "Hello"} Done.', ("Hello", "en")),
        ('[{"language": "kn", "transcript": "ನಮಸ್ಕಾರ"}]', ("ನಮಸ್ಕಾರ", "kn")),
        ("Hello, how are you?", ("Hello, how are you?", None)),
        ('{"language": "en", "transcript":', ("", None)),
        ('{"language": "en", "transcript": "Hello, how ar', ("", None)),
        ('{"language": "en", "transcript": {"text": "Hello"}}', ("", "en")),
        ("[]", ("", None)),
    ],
)
def test_transcription_replies_never_leak_json(raw, expected):
    assert parse_transcription(raw) == expected


async def test_unreadable_or_unavailable_transcription_is_an_error_not_a_message(client, factory, gemini, monkeypatch):
    monkeypatch.setattr(FakeGemini, "answer", lambda self, parts: '{"language": "en", "transcript":')
    for path in ("transcribe", "voice"):
        res = await client.post(f"/api/v1/chat/{path}", files={"file": ("voice.webm", b"audio", "audio/webm")})
        assert res.status_code == 400 and "{" not in res.json()["detail"]
    monkeypatch.setattr(settings, "gemini_api_key", "")
    assert (await _dictate(client, "en")).json()["detail"] == "Voice input is not available right now. Please type instead."
    assert await _count(factory, ChatMessage) == 0


@pytest.mark.parametrize("text", ["pcos diet plan", "hi", "How much sleep does my baby need?", "my pet is a help", "I am tired today"])
async def test_english_is_still_english(text):
    assert await TranslationService().detect_message_language(text, fallback="en") == "en"
