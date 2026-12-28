"""E3 direct messaging: who can read and send in each conversation."""

import json
from collections.abc import AsyncIterator
from datetime import datetime, timezone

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
from app.models.carecircle import CareCircleAccess
from app.models.doctor import DoctorPatient
from app.models.user import User

BASE = "/api/v1/messages/conversations"


@pytest.fixture
async def dm_api() -> AsyncIterator[tuple[AsyncClient, async_sessionmaker[AsyncSession], dict]]:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    current: dict[str, User | None] = {"user": None}

    async def override_db() -> AsyncIterator[AsyncSession]:
        async with session_factory() as session:
            yield session

    async def override_current_user() -> User:
        if current["user"] is None:
            raise HTTPException(status_code=401, detail="Not authenticated")
        return current["user"]

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            yield client, session_factory, current
    finally:
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_current_user, None)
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
async def world(dm_api):
    client, session_factory, current = dm_api
    async with session_factory() as db:
        mother = await _user(db, UserRole.MOTHER, "Mother One")
        other_mother = await _user(db, UserRole.MOTHER, "Mother Two")
        doctor = await _user(db, UserRole.DOCTOR, "Doctor One")
        other_doctor = await _user(db, UserRole.DOCTOR, "Doctor Two")
        caregiver = await _user(db, UserRole.CAREGIVER, "Caregiver One")
        other_caregiver = await _user(db, UserRole.CAREGIVER, "Caregiver Two")
        admin = await _user(db, UserRole.ADMIN, "Admin One")
        db.add(DoctorPatient(doctor_id=doctor.id, patient_id=mother.id, status="active"))
        db.add(DoctorPatient(doctor_id=other_doctor.id, patient_id=other_mother.id, status="active"))
        access = CareCircleAccess(
            user_id=mother.id,
            requester_id=caregiver.id,
            relationship_label="Sister",
            status="approved",
            responded_at=datetime.now(timezone.utc),
        )
        db.add(access)
        db.add(
            CareCircleAccess(
                user_id=other_mother.id, requester_id=other_caregiver.id, status="approved", responded_at=datetime.now(timezone.utc)
            )
        )
        await db.commit()
    users = {
        "mother": mother,
        "other_mother": other_mother,
        "doctor": doctor,
        "other_doctor": other_doctor,
        "caregiver": caregiver,
        "other_caregiver": other_caregiver,
        "admin": admin,
    }

    async def as_user(name: str) -> AsyncClient:
        current["user"] = users[name]
        return client

    return client, session_factory, users, as_user, access


async def _list(as_user, name: str) -> list[dict]:
    client = await as_user(name)
    response = await client.get(BASE)
    assert response.status_code == 200, response.text
    return response.json()["conversations"]


async def _mother_convs(as_user) -> dict[str, dict]:
    return {c["kind"]: c for c in await _list(as_user, "mother")}


async def test_conversations_created_automatically_with_audit(world):
    _, session_factory, users, as_user, _ = world
    convs = await _mother_convs(as_user)
    assert set(convs) == {"care_team", "mother_doctor", "mother_caregiver"}
    assert convs["mother_doctor"]["doctor_name"] == "Doctor One"
    assert convs["mother_caregiver"]["caregiver_name"] == "Caregiver One"
    assert {m["role"] for m in convs["care_team"]["members"]} == {"mother", "doctor", "caregiver"}

    # Listing again does not duplicate anything.
    assert len(await _list(as_user, "mother")) == 3

    async with session_factory() as db:
        actions = [a.action for a in (await db.scalars(select(AuditLog))).all()]
    assert actions.count("DM_CONVERSATION_CREATED") == 3
    assert actions.count("DM_MEMBER_ADDED") == 3 + 2 + 2  # care team: 3 members; each private chat: 2


async def test_each_role_sees_only_its_own_conversations(world):
    _, _, _, as_user, _ = world
    assert {c["kind"] for c in await _list(as_user, "doctor")} == {"care_team", "mother_doctor"}
    assert {c["kind"] for c in await _list(as_user, "caregiver")} == {"care_team", "mother_caregiver"}
    other_doctor_convs = await _list(as_user, "other_doctor")
    assert {c["mother_name"] for c in other_doctor_convs} == {"Mother Two"}

    client = await as_user("admin")
    assert (await client.get(BASE)).status_code == 403


async def test_private_chats_are_hidden_from_the_other_party(world):
    _, _, _, as_user, _ = world
    convs = await _mother_convs(as_user)
    doctor_private = convs["mother_doctor"]["id"]
    caregiver_private = convs["mother_caregiver"]["id"]

    client = await as_user("caregiver")
    assert (await client.get(f"{BASE}/{doctor_private}/messages")).status_code == 404
    assert (await client.post(f"{BASE}/{doctor_private}/messages", json={"body": "hi"})).status_code == 404

    client = await as_user("doctor")
    assert (await client.get(f"{BASE}/{caregiver_private}/messages")).status_code == 404
    assert (await client.post(f"{BASE}/{caregiver_private}/messages", json={"body": "hi"})).status_code == 404


@pytest.mark.parametrize("outsider", ["other_doctor", "other_caregiver", "other_mother"])
async def test_outsiders_cannot_read_or_send_anything(world, outsider):
    _, _, _, as_user, _ = world
    convs = await _mother_convs(as_user)
    client = await as_user(outsider)
    for conv in convs.values():
        assert (await client.get(f"{BASE}/{conv['id']}/messages")).status_code == 404
        assert (await client.post(f"{BASE}/{conv['id']}/messages", json={"body": "hi"})).status_code == 404


async def test_send_read_and_unread_counts(world):
    _, _, _, as_user, _ = world
    team = (await _mother_convs(as_user))["care_team"]["id"]

    client = await as_user("mother")
    sent = await client.post(f"{BASE}/{team}/messages", json={"body": "  Scan went well  "})
    assert sent.status_code == 201
    assert sent.json()["body"] == "Scan went well"
    assert (await client.post(f"{BASE}/{team}/messages", json={"body": "   "})).status_code == 422
    assert (await _mother_convs(as_user))["care_team"]["unread_count"] == 0

    for reader in ("doctor", "caregiver"):
        listed = {c["kind"]: c for c in await _list(as_user, reader)}
        assert listed["care_team"]["unread_count"] == 1
        client = await as_user(reader)
        messages = (await client.get(f"{BASE}/{team}/messages")).json()["messages"]
        assert [m["body"] for m in messages] == ["Scan went well"]
        assert messages[0]["sender_role"] == "mother" and messages[0]["is_mine"] is False
        listed = {c["kind"]: c for c in await _list(as_user, reader)}
        assert listed["care_team"]["unread_count"] == 0

    client = await as_user("caregiver")
    assert (await client.post(f"{BASE}/{team}/messages", json={"body": "I'll drive her"})).status_code == 201
    response = await (await as_user("mother")).get(BASE)
    assert response.json()["total_unread"] == 1


async def test_revoking_consent_removes_caregiver_at_once(world):
    _, session_factory, _, as_user, access = world
    convs = await _mother_convs(as_user)
    team, caregiver_private = convs["care_team"]["id"], convs["mother_caregiver"]["id"]

    client = await as_user("caregiver")
    assert (await client.get(f"{BASE}/{team}/messages")).status_code == 200

    client = await as_user("mother")
    assert (await client.post(f"/api/v1/carecircle/requests/{access.id}/revoke")).status_code == 200

    client = await as_user("caregiver")
    for conv_id in (team, caregiver_private):
        assert (await client.get(f"{BASE}/{conv_id}/messages")).status_code == 404
        assert (await client.post(f"{BASE}/{conv_id}/messages", json={"body": "hello?"})).status_code == 404
    assert await _list(as_user, "caregiver") == []

    convs = await _mother_convs(as_user)
    assert set(convs) == {"care_team", "mother_doctor"}
    assert {m["role"] for m in convs["care_team"]["members"]} == {"mother", "doctor"}
    # The mother cannot keep writing into the closed private chat either.
    client = await as_user("mother")
    assert (await client.post(f"{BASE}/{caregiver_private}/messages", json={"body": "x"})).status_code == 404

    async with session_factory() as db:
        removed = (await db.scalars(select(AuditLog).where(AuditLog.action == "DM_MEMBER_REMOVED"))).all()
    removed_from = {json.loads(a.metadata_json)["kind"] for a in removed}
    assert removed_from == {"care_team", "mother_caregiver"}


async def test_live_consent_check_blocks_without_resync(world):
    """Even if membership rows were never re-synced, the live consent check blocks the caregiver."""
    _, session_factory, _, as_user, access = world
    team = (await _mother_convs(as_user))["care_team"]["id"]
    async with session_factory() as db:
        row = await db.get(CareCircleAccess, access.id)
        row.status = "revoked"
        row.revoked_at = datetime.now(timezone.utc)
        await db.commit()
    client = await as_user("caregiver")
    assert (await client.get(f"{BASE}/{team}/messages")).status_code == 404


async def test_ending_care_removes_doctor(world):
    _, _, users, as_user, _ = world
    convs = await _mother_convs(as_user)
    client = await as_user("doctor")
    response = await client.post(f"/api/v1/doctor/patients/{users['mother'].id}/end-care")
    assert response.status_code == 200, response.text
    for kind in ("care_team", "mother_doctor"):
        assert (await client.get(f"{BASE}/{convs[kind]['id']}/messages")).status_code == 404
    assert set(await _mother_convs(as_user)) == {"care_team", "mother_caregiver"}


async def test_unknown_conversation_is_404(world):
    _, _, _, as_user, _ = world
    client = await as_user("mother")
    response = await client.get(f"{BASE}/00000000-0000-0000-0000-000000000000/messages")
    assert response.status_code == 404
