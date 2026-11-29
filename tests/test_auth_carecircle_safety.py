"""Tests for password reset token flow, CareCircle opt-in defaults, and safety gate coverage."""

from __future__ import annotations

from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

import app.models  # noqa: F401
from app.core.database import Base, get_db
from app.core.exceptions import AppError
from app.core.security import UserRole, verify_password
from app.main import app
from app.models.carecircle import CareCircleAccess, CareCircleQR
from app.models.user import User
from app.services.auth import AuthService
from app.services.safety import detect_urgent_symptoms, urgent_response
from app.services.triage import TriageLevel, triage_message


@pytest.mark.asyncio
async def test_forgot_and_reset_password_single_use(db_session):
    auth = AuthService(db_session)
    # Unknown email must silently return None without leaking account existence
    assert await auth.forgot_password("missing-user@example.com") is None

    user = User(
        id=uuid4(),
        name="Reset Mother",
        email="reset-mother@example.com",
        password_hash="$2b$12$placeholderhashplaceholderhashplaceholderhash12",
        role=UserRole.MOTHER,
        preferred_language="en",
        is_active=True,
        is_verified=True,
    )
    db_session.add(user)
    await db_session.commit()

    token = await auth.forgot_password("reset-mother@example.com")
    assert isinstance(token, str) and len(token) > 20

    await auth.reset_password(token, "NewStrongPass#2026")
    await db_session.refresh(user)
    assert verify_password("NewStrongPass#2026", user.password_hash) is True

    # Reusing the same reset token must be rejected
    with pytest.raises(AppError) as exc_info:
        await auth.reset_password(token, "AnotherPass#2026")
    assert exc_info.value.status_code == 401


@pytest.mark.asyncio
async def test_carecircle_approval_defaults_to_opt_in_false():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

    async with session_factory() as db:
        mother = User(
            id=uuid4(), name="Mom", email="mom-optin@example.com", password_hash="x",
            role=UserRole.MOTHER, preferred_language="en", is_active=True, is_verified=True,
        )
        caregiver = User(
            id=uuid4(), name="Caregiver", email="cg-optin@example.com", password_hash="x",
            role=UserRole.CAREGIVER, preferred_language="en", is_active=True, is_verified=True,
        )
        db.add_all([mother, caregiver])
        await db.flush()
        qr = CareCircleQR.create_token(mother.id)
        access = CareCircleAccess(user_id=mother.id, requester_id=caregiver.id, status="pending")
        db.add_all([qr, access])
        await db.commit()
        access_id = access.id

    async def override_db():
        async with session_factory() as s:
            yield s

    from app.api.deps import get_current_user
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = lambda: mother
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.post(
                f"/api/v1/carecircle/requests/{access_id}/respond",
                json={"action": "approve"},
            )
            assert resp.status_code == 200
            assert resp.json()["status"] == "approved"
    finally:
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_current_user, None)

    async with session_factory() as db:
        updated = await db.get(CareCircleAccess, access_id)
        assert updated is not None
        assert updated.share_emergency is False
        assert updated.share_risk_category is False
        assert updated.share_wellness_summary is False
        assert updated.share_doctor_notes is False
        assert updated.share_nutrition is False
        assert updated.share_chat_history is False
    await engine.dispose()


def test_safety_gate_fetal_movement_and_six_language_templates():
    for phrase in (
        "I have noticed reduced fetal movement since morning",
        "My baby isn't moving today",
        "ಮಗುವಿನ ಚಲನೆ ಕಡಿಮೆ ಆಗಿದೆ",
        "बच्चे की हलचल कम लग रही है",
    ):
        assert detect_urgent_symptoms(phrase) == "urgent_medical", phrase
        assert triage_message(phrase).level == TriageLevel.URGENT, phrase

    for lang in ("en", "kn", "hi", "ta", "te", "ml"):
        med = urgent_response("urgent_medical", lang)
        harm = urgent_response("self_harm", lang)
        assert "112" in med
        assert "112" in harm
        if lang != "en":
            assert med != urgent_response("urgent_medical", "en")
            assert harm != urgent_response("self_harm", "en")
