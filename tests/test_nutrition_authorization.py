from collections.abc import AsyncIterator
from datetime import datetime, timezone
from uuid import UUID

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
from app.models.carecircle import CareCircleAccess
from app.models.doctor import DoctorPatient
from app.models.nutrition import NutritionCarePlan, NutritionProfile
from app.models.user import MotherProfile, User


@pytest.fixture
async def nutrition_api() -> AsyncIterator[tuple[AsyncClient, async_sessionmaker[AsyncSession], dict[str, User | None]]]:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    current_user: dict[str, User | None] = {"user": None}

    async def override_db() -> AsyncIterator[AsyncSession]:
        async with session_factory() as session:
            yield session

    async def override_current_user() -> User:
        user = current_user["user"]
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication credentials were not provided")
        return user

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_current_user] = override_current_user
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            yield client, session_factory, current_user
    finally:
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_current_user, None)
        await engine.dispose()


async def create_user(db: AsyncSession, role: UserRole, label: str) -> User:
    user = User(
        name=label,
        email=f"{label.lower().replace(' ', '.')}@example.com",
        password_hash="test-hash",
        role=role,
        preferred_language="en",
        is_active=True,
        is_verified=True,
    )
    db.add(user)
    await db.flush()
    return user


async def create_authorized_connection(
    session_factory: async_sessionmaker[AsyncSession],
    doctor_or_caregiver: User,
    mother: User,
    *,
    nutrition: bool,
    status: str = "approved",
) -> UUID:
    async with session_factory() as db:
        connection = CareCircleAccess(
            user_id=mother.id,
            requester_id=doctor_or_caregiver.id,
            relationship_label="Care team",
            status=status,
            revoked_at=datetime.now(timezone.utc) if status == "revoked" else None,
            share_nutrition=nutrition,
        )
        db.add(connection)
        await db.commit()
        return connection.id


@pytest.mark.asyncio
async def test_mother_preferences_and_daily_actions_are_private(nutrition_api):
    client, session_factory, current_user = nutrition_api
    async with session_factory() as db:
        mother = await create_user(db, UserRole.MOTHER, "Mother")
        caregiver = await create_user(db, UserRole.CAREGIVER, "Caregiver")
        await db.commit()
    current_user["user"] = mother

    saved = await client.put(
        "/api/v1/nutrition/preferences",
        json={
            "dietary_preferences": ["vegetarian"],
            "dietary_restrictions": ["dairy-free"],
            "allergies": ["milk"],
            "breastfeeding": True,
        },
    )
    assert saved.status_code == 200
    assert saved.json()["breastfeeding"] is True

    response = await client.get("/api/v1/nutrition/me")
    assert response.status_code == 200
    assert response.json()["preferences"]["allergies"] == ["milk"]
    assert all("milk" not in " ".join(item["ingredients"]).lower() for item in response.json()["suggestions"])

    suggestion_key = response.json()["suggestions"][0]["key"]
    action = await client.put(
        f"/api/v1/nutrition/interactions/{suggestion_key}?completed=true&saved=true"
    )
    assert action.status_code == 200
    assert action.json()["completed"] is True

    current_user["user"] = caregiver
    denied = await client.get("/api/v1/nutrition/me")
    assert denied.status_code == 403


@pytest.mark.asyncio
async def test_caregiver_requires_active_approved_nutrition_scope(nutrition_api):
    client, session_factory, current_user = nutrition_api
    async with session_factory() as db:
        mother = await create_user(db, UserRole.MOTHER, "Mother")
        caregiver = await create_user(db, UserRole.CAREGIVER, "Caregiver")
        db.add(NutritionProfile(user_id=mother.id, allergies=["peanut"]))
        await db.commit()

    current_user["user"] = caregiver
    missing_connection = await client.get(f"/api/v1/nutrition/caregiver/connections/{mother.id}")
    assert missing_connection.status_code == 404

    access_id = await create_authorized_connection(session_factory, caregiver, mother, nutrition=False)
    scope_denied = await client.get(f"/api/v1/nutrition/caregiver/connections/{access_id}")
    assert scope_denied.status_code == 403

    async with session_factory() as db:
        access = await db.get(CareCircleAccess, access_id)
        assert access is not None
        access.share_nutrition = True
        await db.commit()
    permitted = await client.get(f"/api/v1/nutrition/caregiver/connections/{access_id}")
    assert permitted.status_code == 200
    assert permitted.json()["preferences"]["allergies"] == ["peanut"]
    assert "plans" not in permitted.json()

    async with session_factory() as db:
        access = await db.get(CareCircleAccess, access_id)
        assert access is not None
        access.revoked_at = datetime.now(timezone.utc)
        access.status = "revoked"
        await db.commit()
    revoked = await client.get(f"/api/v1/nutrition/caregiver/connections/{access_id}")
    assert revoked.status_code == 404


@pytest.mark.asyncio
async def test_doctor_patient_scope_draft_publish_and_cross_patient_denial(nutrition_api):
    client, session_factory, current_user = nutrition_api
    async with session_factory() as db:
        doctor = await create_user(db, UserRole.DOCTOR, "Doctor")
        mother = await create_user(db, UserRole.MOTHER, "Mother")
        other_mother = await create_user(db, UserRole.MOTHER, "Other Mother")
        db.add(MotherProfile(user_id=mother.id, pregnancy_status="Second trimester"))
        link = DoctorPatient(doctor_id=doctor.id, patient_id=mother.id, status="active")
        db.add(link)
        await db.commit()
        link_id = link.id
    access_id = await create_authorized_connection(session_factory, doctor, mother, nutrition=True)
    current_user["user"] = doctor

    roster = await client.get("/api/v1/nutrition/doctor/patients")
    assert roster.status_code == 200
    assert [item["id"] for item in roster.json()] == [str(mother.id)]

    unavailable = await client.get(f"/api/v1/nutrition/doctor/patients/{other_mother.id}")
    assert unavailable.status_code == 404

    payload = {
        "title": "Reviewed food plan",
        "applicable_context": ["pregnancy"],
        "meals": [{
            "name": "Lentil and rice bowl",
            "meal_type": "lunch",
            "ingredients": ["lentils", "rice"],
            "serving_size": "As discussed with patient",
            "preparation_instructions": ["Cook thoroughly."],
            "preparation_minutes": 30,
            "substitutions": [],
            "nutrition_facts": [],
            "nutrition_source": None,
        }],
        "preparation_guidance": "Follow the patient's existing clinician guidance.",
        "clinician_note": "Draft for review",
    }
    draft = await client.post(f"/api/v1/nutrition/doctor/patients/{mother.id}/plans", json=payload)
    assert draft.status_code == 200
    assert draft.json()["status"] == "draft"
    assert draft.json()["source"] == "doctor_authored"

    fact_without_source = {**payload, "meals": [{**payload["meals"][0], "nutrition_facts": ["Energy: 100"]}]}
    invalid_facts = await client.post(
        f"/api/v1/nutrition/doctor/patients/{mother.id}/plans",
        json=fact_without_source,
    )
    assert invalid_facts.status_code == 422

    published = await client.post(
        f"/api/v1/nutrition/doctor/patients/{mother.id}/plans/{draft.json()['id']}/publish"
    )
    assert published.status_code == 200
    assert published.json()["status"] == "active"
    assert published.json()["source"] == "doctor_reviewed"

    current_user["user"] = mother
    mother_view = await client.get("/api/v1/nutrition/me")
    assert mother_view.status_code == 200
    assert mother_view.json()["active_plan"]["source"] == "doctor_reviewed"

    current_user["user"] = doctor
    denied_cross_patient_publish = await client.post(
        f"/api/v1/nutrition/doctor/patients/{other_mother.id}/plans/{draft.json()['id']}/publish"
    )
    assert denied_cross_patient_publish.status_code == 404

    # From here on the doctor relies on the CareCircle nutrition scope alone.
    async with session_factory() as db:
        ended = await db.get(DoctorPatient, link_id)
        assert ended is not None
        ended.status = "ended"
        await db.commit()

    async with session_factory() as db:
        access = await db.get(CareCircleAccess, access_id)
        assert access is not None
        access.share_nutrition = False
        await db.commit()
    denied_scope = await client.get(f"/api/v1/nutrition/doctor/patients/{mother.id}")
    assert denied_scope.status_code == 403
    assert (await client.get("/api/v1/nutrition/doctor/patients")).json() == []

    async with session_factory() as db:
        access = await db.get(CareCircleAccess, access_id)
        assert access is not None
        access.share_nutrition = True
        access.status = "revoked"
        access.revoked_at = datetime.now(timezone.utc)
        await db.commit()
    denied_revoked = await client.get(f"/api/v1/nutrition/doctor/patients/{mother.id}")
    assert denied_revoked.status_code == 404

    async with session_factory() as db:
        access = await db.get(CareCircleAccess, access_id)
        plan = await db.scalar(select(NutritionCarePlan).where(NutritionCarePlan.mother_id == mother.id))
        assert access is not None and access.share_nutrition
        assert plan is not None and plan.reviewer_id == doctor.id


async def create_doctor_link(session_factory: async_sessionmaker[AsyncSession], doctor: User, mother: User) -> None:
    async with session_factory() as db:
        db.add(DoctorPatient(doctor_id=doctor.id, patient_id=mother.id, status="active"))
        await db.commit()


@pytest.mark.asyncio
async def test_assigned_doctor_assigns_standard_guideline_and_mother_sees_it(nutrition_api):
    client, session_factory, current_user = nutrition_api
    async with session_factory() as db:
        doctor = await create_user(db, UserRole.DOCTOR, "Assigned Doctor")
        mother = await create_user(db, UserRole.MOTHER, "Mother")
        await db.commit()
    await create_doctor_link(session_factory, doctor, mother)
    current_user["user"] = doctor

    roster = await client.get("/api/v1/nutrition/doctor/patients")
    assert roster.json() == [{"id": str(mother.id), "name": "Mother", "assigned": True}]
    detail = await client.get(f"/api/v1/nutrition/doctor/patients/{mother.id}")
    assert detail.status_code == 200
    assert detail.json()["can_assign"] is True

    unknown = await client.post(
        f"/api/v1/nutrition/doctor/patients/{mother.id}/assign-standard", json={"category": "unknown"}
    )
    assert unknown.status_code == 404

    first = await client.post(
        f"/api/v1/nutrition/doctor/patients/{mother.id}/assign-standard",
        json={"category": "pregnancy", "note": "Small frequent meals."},
    )
    assert first.status_code == 200
    assert first.json()["status"] == "active"
    assert first.json()["source"] == "doctor_reviewed"
    assert first.json()["clinician_note"] == "Small frequent meals."
    assert len(first.json()["meals"]) >= 1

    second = await client.post(
        f"/api/v1/nutrition/doctor/patients/{mother.id}/assign-standard", json={"category": "postpartum"}
    )
    assert second.status_code == 200
    assert second.json()["clinician_note"] is None

    current_user["user"] = mother
    mother_view = (await client.get("/api/v1/nutrition/me")).json()
    assert mother_view["active_plan"]["id"] == second.json()["id"]
    async with session_factory() as db:
        previous = await db.get(NutritionCarePlan, UUID(first.json()["id"]))
        assert previous is not None and previous.status == "archived"


@pytest.mark.asyncio
async def test_only_assigned_doctor_can_assign_nutrition_plans(nutrition_api):
    client, session_factory, current_user = nutrition_api
    async with session_factory() as db:
        assigned = await create_user(db, UserRole.DOCTOR, "Assigned Doctor")
        consented = await create_user(db, UserRole.DOCTOR, "Consented Doctor")
        stranger = await create_user(db, UserRole.DOCTOR, "Other Doctor")
        admin = await create_user(db, UserRole.ADMIN, "Admin")
        caregiver = await create_user(db, UserRole.CAREGIVER, "Caregiver")
        mother = await create_user(db, UserRole.MOTHER, "Mother")
        await db.commit()
    await create_doctor_link(session_factory, assigned, mother)
    await create_authorized_connection(session_factory, consented, mother, nutrition=True)
    assign_url = f"/api/v1/nutrition/doctor/patients/{mother.id}/assign-standard"
    draft_url = f"/api/v1/nutrition/doctor/patients/{mother.id}/plans"
    draft_payload = {
        "title": "Draft",
        "meals": [{"name": "Dal", "meal_type": "lunch", "ingredients": ["dal"], "preparation_instructions": ["Cook."]}],
    }

    # A doctor with only a CareCircle nutrition scope may view but not assign.
    current_user["user"] = consented
    roster = await client.get("/api/v1/nutrition/doctor/patients")
    assert roster.json() == [{"id": str(mother.id), "name": "Mother", "assigned": False}]
    detail = await client.get(f"/api/v1/nutrition/doctor/patients/{mother.id}")
    assert detail.status_code == 200 and detail.json()["can_assign"] is False
    assert (await client.post(assign_url, json={"category": "pregnancy"})).status_code == 403
    assert (await client.post(draft_url, json=draft_payload)).status_code == 403

    # An unrelated doctor cannot see or assign.
    current_user["user"] = stranger
    assert (await client.get("/api/v1/nutrition/doctor/patients")).json() == []
    assert (await client.post(assign_url, json={"category": "pregnancy"})).status_code == 404

    # Admin oversight can view but cannot assign.
    current_user["user"] = admin
    assert (await client.get(f"/api/v1/nutrition/doctor/patients/{mother.id}")).status_code == 200
    assert (await client.post(assign_url, json={"category": "pregnancy"})).status_code == 403

    # Caregivers and mothers cannot use the doctor endpoint.
    for user in (caregiver, mother):
        current_user["user"] = user
        assert (await client.post(assign_url, json={"category": "pregnancy"})).status_code == 403

    # An ended assignment removes the right to assign.
    current_user["user"] = assigned
    assert (await client.post(assign_url, json={"category": "pregnancy"})).status_code == 200
    async with session_factory() as db:
        link = await db.scalar(select(DoctorPatient).where(DoctorPatient.doctor_id == assigned.id))
        assert link is not None
        link.status = "ended"
        await db.commit()
    assert (await client.post(assign_url, json={"category": "pcos"})).status_code == 404


@pytest.mark.asyncio
async def test_caregiver_sees_assigned_plan_only_with_nutrition_scope(nutrition_api):
    client, session_factory, current_user = nutrition_api
    async with session_factory() as db:
        doctor = await create_user(db, UserRole.DOCTOR, "Assigned Doctor")
        caregiver = await create_user(db, UserRole.CAREGIVER, "Caregiver")
        mother = await create_user(db, UserRole.MOTHER, "Mother")
        await db.commit()
    await create_doctor_link(session_factory, doctor, mother)
    access_id = await create_authorized_connection(session_factory, caregiver, mother, nutrition=False)

    current_user["user"] = doctor
    assigned = await client.post(
        f"/api/v1/nutrition/doctor/patients/{mother.id}/assign-standard",
        json={"category": "pcos", "note": "Discuss at next visit."},
    )
    assert assigned.status_code == 200

    current_user["user"] = caregiver
    assert (await client.get(f"/api/v1/nutrition/caregiver/connections/{access_id}")).status_code == 403

    async with session_factory() as db:
        access = await db.get(CareCircleAccess, access_id)
        assert access is not None
        access.share_nutrition = True
        await db.commit()
    permitted = await client.get(f"/api/v1/nutrition/caregiver/connections/{access_id}")
    assert permitted.status_code == 200
    assert permitted.json()["active_plan"]["id"] == assigned.json()["id"]
    assert permitted.json()["active_plan"]["clinician_note"] == "Discuss at next visit."
