import asyncio
import os
import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from sqlalchemy import select  # noqa: E402

from app.core.database import AsyncSessionLocal, Base, engine, ensure_sqlite_schema  # noqa: E402
from app.core.security import UserRole, hash_password  # noqa: E402
from app.models.carecircle import CareCircleQR  # noqa: E402
from app.models.caregiver import CaregiverContent  # noqa: E402
from app.models.enums import MoodOption, RiskLevel  # noqa: E402
from app.models.nutrition import HydrationLog, NutritionPlan  # noqa: E402
from app.models.pcos import PCOSPrediction  # noqa: E402
from app.models.ppd import PPDAssessment  # noqa: E402
from app.models.user import MotherProfile, User  # noqa: E402
from app.models.wellness import Cycle, Journal, Mood, Symptom  # noqa: E402
from app.core.config import settings  # noqa: E402


DEV_FALLBACK_PASSWORD = "Password123!"
DEMO_EMAILS = ("doctor@nurtureher.com", "mother@nurtureher.com", "caregiver@nurtureher.com", "admin@nurtureher.com")
WEAK_PASSWORDS = {DEV_FALLBACK_PASSWORD.lower(), "password", "changeme", "admin123"}


class SeedConfigError(RuntimeError):
    pass


def is_strong_password(value: str) -> bool:
    """At least 12 characters with upper, lower, digit and symbol, and not a known demo default."""
    return (
        len(value) >= 12
        and any(c.islower() for c in value)
        and any(c.isupper() for c in value)
        and any(c.isdigit() for c in value)
        and any(not c.isalnum() for c in value)
        and value.lower() not in WEAK_PASSWORDS
    )


def resolve_seed_passwords(environment: str, env: dict[str, str] | None = None) -> tuple[str, str]:
    """Return (demo_password, admin_password).

    Development keeps the documented fallback for every account. Production refuses to seed
    unless NURTUREHER_DEMO_PASSWORD and a different NURTUREHER_ADMIN_PASSWORD are both set and strong.
    """
    env = dict(os.environ) if env is None else env
    demo = env.get("NURTUREHER_DEMO_PASSWORD", "").strip()
    admin = env.get("NURTUREHER_ADMIN_PASSWORD", "").strip()
    if environment.lower() != "production":
        demo = demo or DEV_FALLBACK_PASSWORD
        return demo, admin or demo
    if not is_strong_password(demo):
        raise SeedConfigError("NURTUREHER_DEMO_PASSWORD must be set to a strong password (12+ chars, upper, lower, digit, symbol) in production")
    if not is_strong_password(admin):
        raise SeedConfigError("NURTUREHER_ADMIN_PASSWORD must be set to a strong password (12+ chars, upper, lower, digit, symbol) in production")
    if admin == demo:
        raise SeedConfigError("NURTUREHER_ADMIN_PASSWORD must differ from NURTUREHER_DEMO_PASSWORD")
    return demo, admin


async def ensure_user(db, email: str, name: str, password: str, role: UserRole) -> User:
    existing = await db.scalar(select(User).where(User.email == email))
    if existing:
        return existing
    new_user = User(
        email=email,
        name=name,
        password_hash=hash_password(password),
        role=role,
        is_verified=True,
        is_active=True,
    )
    db.add(new_user)
    await db.flush()
    return new_user


async def seed_demo_if_missing() -> bool:
    """Seed the demo data when any demo account is absent. Returns True if seeding ran.

    Existing installs are left untouched, so edits to the demo accounts survive restarts.
    """
    async with AsyncSessionLocal() as db:
        found = set(await db.scalars(select(User.email).where(User.email.in_(DEMO_EMAILS))))
    if found == set(DEMO_EMAILS):
        return False
    await main()
    return True


async def ensure_content(db, title: str, description: str, category: str, video_url: str | None = None) -> None:
    existing = await db.scalar(select(CaregiverContent).where(CaregiverContent.title == title))
    if existing:
        return
    db.add(CaregiverContent(title=title, description=description, video_url=video_url, category=category))


async def ensure_nutrition_plan(db, category: str, phase: str, meal_type: str, title: str, description: str, local_foods: str, key_nutrients: str) -> None:
    existing = await db.scalar(select(NutritionPlan).where(NutritionPlan.title == title))
    if existing:
        return
    db.add(
        NutritionPlan(
            category=category,
            phase=phase,
            meal_type=meal_type,
            title=title,
            description=description,
            local_foods=local_foods,
            key_nutrients=key_nutrients,
            is_affordable_local=True,
        )
    )


async def main() -> None:
    demo_pwd, admin_pwd = resolve_seed_passwords(settings.environment)

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.run_sync(ensure_sqlite_schema)

    async with AsyncSessionLocal() as db:
        print("Seeding NurtureHer AI demo environment...")

        # 1. Seed Core Demo Users
        doctor = await ensure_user(db, "doctor@nurtureher.com", "Dr. Priya Rao, MD", demo_pwd, UserRole.DOCTOR)
        doctor.custom_id = "DOC-100001"
        doctor.medical_license = "MCI-2024-98765"
        doctor.is_verified = True

        mother = await ensure_user(db, "mother@nurtureher.com", "Ananya Sharma", demo_pwd, UserRole.MOTHER)
        mother.custom_id = "MTH-100001"
        mother.assigned_doctor_id = "DOC-100001"
        mother.age = 28
        mother.is_verified = True

        caregiver = await ensure_user(db, "caregiver@nurtureher.com", "Ramesh Sharma", demo_pwd, UserRole.CAREGIVER)
        caregiver.custom_id = "CRG-100001"
        caregiver.assigned_mother_id = "MTH-100001"
        caregiver.is_verified = True

        await ensure_user(db, "admin@nurtureher.com", "NurtureHer Administrator", admin_pwd, UserRole.ADMIN)

        from app.models.doctor import DoctorPatient
        from app.models.carecircle import CareCircleAccess
        existing_dp = await db.scalar(
            select(DoctorPatient).where(DoctorPatient.doctor_id == doctor.id, DoctorPatient.patient_id == mother.id)
        )
        if not existing_dp:
            db.add(DoctorPatient(doctor_id=doctor.id, patient_id=mother.id, status="active"))

        existing_cca = await db.scalar(
            select(CareCircleAccess).where(CareCircleAccess.user_id == mother.id, CareCircleAccess.requester_id == caregiver.id)
        )
        if not existing_cca:
            # Scopes default to off; the demo mother has opted in to these three for her caregiver.
            db.add(
                CareCircleAccess(
                    user_id=mother.id,
                    requester_id=caregiver.id,
                    relationship_label="Caregiver",
                    status="approved",
                    share_emergency=True,
                    share_risk_category=True,
                    share_wellness_summary=True,
                )
            )

        print("Verified demo users: Mother, Doctor, Caregiver, Admin")

        # 2. Seed Mother Profile
        existing_profile = await db.scalar(select(MotherProfile).where(MotherProfile.user_id == mother.id))
        if not existing_profile:
            db.add(
                MotherProfile(
                    user_id=mother.id,
                    age=28,
                    weight=62.5,
                    height=162.0,
                    blood_group="O+",
                    pregnancy_status="2nd Trimester (Weeks 13-26)",
                    delivery_date=date.today() + timedelta(days=120),
                    emergency_contact="+91 98765 43210",
                    district="Bengaluru Urban",
                    village="Yelahanka",
                )
            )

        # 3. Seed Clinical Screenings for Mother
        existing_pcos = await db.scalar(select(PCOSPrediction).where(PCOSPrediction.user_id == mother.id))
        if not existing_pcos:
            db.add(
                PCOSPrediction(
                    user_id=mother.id,
                    risk_level=RiskLevel.MODERATE,
                    probability=0.58,
                    recommendations="Maintain complex carbohydrate intake, light 30-min walking after dinner, and repeat fasting lipid panel in 3 months.",
                )
            )

        existing_ppd = await db.scalar(select(PPDAssessment).where(PPDAssessment.user_id == mother.id))
        if not existing_ppd:
            db.add(
                PPDAssessment(
                    user_id=mother.id,
                    epds_score=6,
                    sentiment="balanced and peaceful",
                    risk_level=RiskLevel.LOW,
                )
            )

        # 4. Seed Cycles, Moods, Symptoms, Journals, Hydration
        existing_cycle = await db.scalar(select(Cycle).where(Cycle.user_id == mother.id))
        if not existing_cycle:
            db.add(
                Cycle(
                    user_id=mother.id,
                    last_period_date=date.today() - timedelta(days=20),
                    cycle_length=29,
                    next_period_prediction=date.today() + timedelta(days=9),
                )
            )

        existing_mood = await db.scalar(select(Mood).where(Mood.user_id == mother.id))
        if not existing_mood:
            db.add(Mood(user_id=mother.id, mood=MoodOption.HAPPY, note="Feeling baby kicks! Energetic morning."))
            db.add(Mood(user_id=mother.id, mood=MoodOption.TIRED, note="Long afternoon commute, resting now."))

        existing_symptom = await db.scalar(select(Symptom).where(Symptom.user_id == mother.id))
        if not existing_symptom:
            db.add(Symptom(user_id=mother.id, fatigue=True, headache=False, sleep_issue=False, anxiety=False, cramps=False))

        existing_journal = await db.scalar(select(Journal).where(Journal.user_id == mother.id))
        if not existing_journal:
            db.add(
                Journal(
                    user_id=mother.id,
                    title="Week 20 Milestone Check",
                    content="Had our scheduled antenatal checkup with Dr. Priya today. Heartbeat is strong at 142 bpm. Hydration goal on track.",
                )
            )

        existing_hydration = await db.scalar(select(HydrationLog).where(HydrationLog.user_id == mother.id, HydrationLog.log_date == date.today()))
        if not existing_hydration:
            db.add(HydrationLog(user_id=mother.id, log_date=date.today(), cups=6, target_cups=8))

        # 5. Seed CareCircle QR
        existing_qr = await db.scalar(select(CareCircleQR).where(CareCircleQR.user_id == mother.id))
        if not existing_qr:
            db.add(CareCircleQR.create_token(mother.id, valid_days=30))

        # 6. Seed Nutrition Plans
        await ensure_nutrition_plan(
            db,
            category="pregnancy",
            phase="Trimester 2/3",
            meal_type="breakfast",
            title="Iron & Calcium Power Porridge",
            description="Traditional sprouted ragi porridge cooked with milk, sweetened with jaggery, topped with crushed almonds.",
            local_foods="Sprouted Ragi, Milk, Jaggery, Almonds",
            key_nutrients="Iron, Calcium, Folate, Dietary Fiber",
        )
        await ensure_nutrition_plan(
            db,
            category="pregnancy",
            phase="Trimester 2/3",
            meal_type="lunch",
            title="Moringa Leaf Sambar with Brown Rice",
            description="Lentil stew simmered with drumstick leaves and local squash, served with red/brown rice and fresh curd.",
            local_foods="Toor dal, Moringa (drumstick) leaves, Curd, Brown rice",
            key_nutrients="Plant Protein, Vitamin C, Iron, Probiotics",
        )
        await ensure_nutrition_plan(
            db,
            category="pcos",
            phase="Low GI & Anti-Inflammatory",
            meal_type="dinner",
            title="Mixed Sprout Salad with Spiced Chaat",
            description="Steamed green gram and horsegram sprouts tossed with chopped cucumber, tomato, lemon juice, and roasted cumin.",
            local_foods="Green gram sprouts, Horsegram, Lemon, Cumin",
            key_nutrients="Low Glycemic Complex Carb, High Fiber, Zinc",
        )

        # 7. Seed Caregiver Content
        await ensure_content(
            db,
            "Newborn soothing & kangaroo care",
            "Practical step-by-step guidance on skin-to-skin kangaroo care, safe burping techniques, and calming fussy newborns.",
            "video",
        )
        await ensure_content(
            db,
            "Shared nighttime support protocol",
            "Effective nighttime duty shifts for caregivers to ensure new mothers obtain at least 4 hours of uninterrupted REM sleep.",
            "tip",
        )
        await ensure_content(
            db,
            "Recognizing postpartum warning signs",
            "Critical clinical signs (fever > 100.4°F, sudden shortness of breath, heavy bleeding, severe sadness) requiring 112 escalation.",
            "article",
        )

        await db.commit()
        print("Seeding completed successfully! All demo roles, clinical data, and guides are ready.")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except SeedConfigError as exc:
        print(f"Seed refused: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc
