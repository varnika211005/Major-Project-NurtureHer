"""Tests for the rebuilt 3-role AI Chat Engine, pure-NumPy retriever, sessions & consent gates."""

from __future__ import annotations

from uuid import uuid4

import pytest

from app.core.security import UserRole
from app.models.carecircle import CareCircleAccess
from app.models.doctor import DoctorPatient
from app.models.enums import MoodOption
from app.models.user import MotherProfile, User
from app.models.wellness import Mood
from app.services.ai_chat_engine import AIChatEngine
from app.services.knowledge_retriever import get_knowledge_retriever


async def _create_user(db_session, *, name: str, role: UserRole) -> User:
    u = User(
        id=uuid4(),
        name=name,
        email=f"{name.lower().replace(' ', '-')}-{uuid4().hex[:6]}@example.com",
        password_hash="hashed",
        role=role,
        preferred_language="en",
        is_active=True,
        is_verified=True,
    )
    db_session.add(u)
    await db_session.commit()
    return u


def test_knowledge_retriever_loads_corpus_and_respects_audience():
    retriever = get_knowledge_retriever()
    assert len(retriever.chunks) > 500

    tired_hits = retriever.retrieve("Why am I tired today? I feel exhausted.", audience="all", top_k=4)
    assert len(tired_hits) >= 1
    assert all(hit.audience == "all" for hit in tired_hits)

    doctor_hits = retriever.retrieve("Obstetric hemorrhage uterine atony protocol", audience="doctor", top_k=5)
    assert len(doctor_hits) >= 1


@pytest.mark.asyncio
async def test_mother_chatbot_sessions_scope_and_multilingual_detection(db_session, monkeypatch):
    mother = await _create_user(db_session, name="Priya Sharma", role=UserRole.MOTHER)
    db_session.add(MotherProfile(user_id=mother.id, age=28, pregnancy_status="Postpartum", blood_group="O+"))
    await db_session.commit()
    engine = AIChatEngine(db_session)
    # Keep deterministic offline execution in unit tests
    monkeypatch.setattr(engine.gemini, "api_key", "")

    # Everyday wellness ("Why am I tired today?") must be answered cleanly, NOT rejected
    reply1 = await engine.send_mother_message(
        user=mother,
        message="Why am I tired today?",
        language="en",
    )
    assert reply1.session_id is not None
    assert reply1.language == "en"
    assert "only help with medical" not in reply1.response.lower()

    # Follow-up in same session reuses session_id
    reply2 = await engine.send_mother_message(
        user=mother,
        message="Could low iron cause it?",
        language="en",
        session_id=reply1.session_id,
    )
    assert reply2.session_id == reply1.session_id

    # New chat (omitting session_id) creates an isolated session
    reply3 = await engine.send_mother_message(
        user=mother,
        message="ನನಗೆ ಇಂದು ತುಂಬಾ ಸುಸ್ತಾಗುತ್ತಿದೆ",
        language="en",  # Auto-detection must override UI English hint!
    )
    assert reply3.session_id != reply1.session_id
    assert reply3.language == "kn"

    # Non-medical trivia politely refused
    trivia = await engine.send_mother_message(
        user=mother,
        message="Who won the IPL match yesterday?",
        language="en",
    )
    assert "wellness" in trivia.response.lower() or "maternal" in trivia.response.lower()

    sessions = await engine.list_sessions(user=mother, role="mother")
    assert len(sessions) == 3

    deleted = await engine.delete_session(user=mother, role="mother", session_id=reply1.session_id)
    assert deleted == 2
    remaining = await engine.list_sessions(user=mother, role="mother")
    assert len(remaining) == 2


@pytest.mark.asyncio
async def test_mother_six_language_script_autodetection(db_session, monkeypatch):
    mother = await _create_user(db_session, name="Anita", role=UserRole.MOTHER)
    engine = AIChatEngine(db_session)
    monkeypatch.setattr(engine.gemini, "api_key", "")

    samples = {
        "kn": "ನನಗೆ ಇಂದು ತಲೆನೋವು ಇದೆ",
        "hi": "मुझे आज बहुत थकान महसूस हो रही है",
        "ta": "எனக்கு இன்று மிகவும் சோர்வாக உள்ளது",
        "te": "నాకు ఈరోజు చాలా అలసటగా ఉంది",
        "ml": "എനിക്ക് ഇന്ന് വളരെ ക്ഷീണം തോന്നുന്നു",
    }
    for expected_lang, text in samples.items():
        reply = await engine.send_mother_message(user=mother, message=text, language="en")
        assert reply.language == expected_lang


@pytest.mark.asyncio
async def test_caregiver_chatbot_consent_gate_for_mother_queries(db_session, monkeypatch):
    mother = await _create_user(db_session, name="Lakshmi Devi", role=UserRole.MOTHER)
    caregiver = await _create_user(db_session, name="Ramesh Caregiver", role=UserRole.CAREGIVER)
    db_session.add(Mood(user_id=mother.id, mood=MoodOption.TIRED, note="Low sleep"))
    await db_session.commit()

    engine = AIChatEngine(db_session)
    monkeypatch.setattr(engine.gemini, "api_key", "")

    # Before CareCircle approval: cannot leak mother's status
    denied = await engine.send_caregiver_message(
        caregiver=caregiver,
        message="How is she doing today?",
        language="en",
    )
    assert denied.has_maternal_data is False
    assert denied.maternal_consent_status == "Not connected"
    assert "carecircle" in denied.response.lower()

    # Approve CareCircle link
    db_session.add(
        CareCircleAccess(
            user_id=mother.id,
            requester_id=caregiver.id,
            status="approved",
            relationship_label="Spouse",
            share_emergency=True,
            share_risk_category=True,
            share_wellness_summary=True,
        )
    )
    await db_session.commit()

    allowed = await engine.send_caregiver_message(
        caregiver=caregiver,
        message="How is Lakshmi doing today?",
        language="en",
    )
    assert allowed.has_maternal_data is True
    assert allowed.maternal_consent_status == "Verified"


@pytest.mark.asyncio
async def test_doctor_chatbot_patient_assignment_scoping(db_session, monkeypatch):
    assigned_mother = await _create_user(db_session, name="Kavya Rao", role=UserRole.MOTHER)
    stranger_mother = await _create_user(db_session, name="Stranger Mother", role=UserRole.MOTHER)
    doctor = await _create_user(db_session, name="Dr. Meera", role=UserRole.DOCTOR)

    db_session.add(
        DoctorPatient(doctor_id=doctor.id, patient_id=assigned_mother.id, status="active")
    )
    db_session.add(Mood(user_id=assigned_mother.id, mood=MoodOption.ANXIOUS, note="Worry about recovery"))
    await db_session.commit()

    engine = AIChatEngine(db_session)
    monkeypatch.setattr(engine.gemini, "api_key", "")

    # Unassigned patient request must NOT disclose patient data
    blocked = await engine.send_doctor_message(
        doctor=doctor,
        message="How is this patient?",
        language="en",
        patient_id=stranger_mother.id,
    )
    assert blocked.patient_scope_applied is False
    assert blocked.patient_id is None

    # Named query for assigned patient matches automatically
    scoped = await engine.send_doctor_message(
        doctor=doctor,
        message="How is Kavya doing?",
        language="en",
    )
    assert scoped.patient_scope_applied is True
    assert scoped.patient_id == assigned_mother.id
    assert scoped.patient_name == "Kavya Rao"
    assert "Kavya Rao" in scoped.response
