"""Gentle daily check-ins: one question a day, deterministic scoring, the existing safety gate.

Not a diagnosis and not a replacement for the EPDS. Scores come only from the tap scale (1-5, 5 = good for
every topic); no AI is involved in scoring or in the trend rules.

Safety: every text or voice answer runs through the same steps as a chat message
(``AIChatEngine.send_mother_message``): language detection, English translation, ``assess_message_safety``
and ``triage_message``. An urgent verdict returns the approved emergency template, opens the escalation case
and raises the live care-team alert. Nothing here decides what is urgent.

Trend thresholds are product rules pending clinical review, like the triage rules.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditLog
from app.models.carecircle import CareCircleAccess
from app.models.checkin import CheckinTrendNotice, DailyCheckin
from app.models.doctor import DoctorPatient
from app.models.user import MotherProfile, User
from app.services.ai_chat_engine import AIChatEngine
from app.services.care_alerts import raise_alert_safely
from app.services.escalation import escalate_from_chat
from app.services.gemini_service import GeminiService
from app.services.knowledge_retriever import get_knowledge_retriever
from app.services.safety import urgent_response
from app.services.safety_classifier import assess_message_safety
from app.services.triage import TriageLevel, triage_message

logger = logging.getLogger(__name__)

TOPICS = ("sleep", "energy", "mood", "support", "bonding", "appetite", "worry")
# A check-in day is a calendar day in India, where the app is used (fixed offset, no daylight saving).
CHECKIN_TZ = timezone(timedelta(hours=5, minutes=30))

LOW_SCORE = 2  # a "low day" is a tap of 1 or 2
LOW_STREAK_DAYS = 3
LOW_AVERAGE = 2.5  # below the scale's midpoint of 3 by a clear margin
MIN_ANSWERS_FOR_AVERAGE = 3
WEEK_DAYS = 7
DOCTOR_DAYS = 14
TIP_MAX_SCORE = 3
NOTICE_COOLDOWN = timedelta(days=7)

# Each translated tip (frontend ``checkin.tips``) restates one chunk of the existing knowledge base.
TIP_SOURCES = {
    "sleep": "curated-ppd-01",
    "energy": "curated-wellness-fatigue-01",
    "mood": "curated-ppd-01",
    "support": "curated-ppd-01",
    "bonding": "who-pnc-2022-p163c1",
    "appetite": "curated-wellness-fatigue-01",
    "worry": "who-pmh-2022-p23c2",
}


class CheckinError(ValueError):
    """The question on screen is not today's question (for example the day changed)."""


def aware(value: datetime) -> datetime:
    # SQLite returns naive datetimes; treat them as UTC.
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def today() -> date:
    return datetime.now(CHECKIN_TZ).date()


def topic_for(day: date, *, include_bonding: bool = True) -> str:
    """The rotating question of the day; each topic comes up once per rotation."""
    pool = TOPICS if include_bonding else tuple(t for t in TOPICS if t != "bonding")
    return pool[day.toordinal() % len(pool)]


def low_trend_reason(scores: dict[date, int], day: date) -> str | None:
    """'low_streak' (3 low calendar days in a row), 'low_average' (last 7 days) or None. Pure function.

    The streak ends at her latest answer of the week, so it still counts if she then stops answering.
    """
    week = {d: s for d, s in scores.items() if day - timedelta(days=WEEK_DAYS - 1) <= d <= day}
    if not week:
        return None
    latest = max(week)
    if all((score := scores.get(latest - timedelta(days=i))) is not None and score <= LOW_SCORE for i in range(LOW_STREAK_DAYS)):
        return "low_streak"
    if len(week) >= MIN_ANSWERS_FOR_AVERAGE and sum(week.values()) / len(week) < LOW_AVERAGE:
        return "low_average"
    return None


def _audit(db: AsyncSession, actor_id: UUID, action: str, resource: str, **metadata: str) -> None:
    # Never the score or her words.
    db.add(AuditLog(user_id=actor_id, action=action, resource=resource, metadata_json=json.dumps(metadata)))


async def topic_for_mother(db: AsyncSession, mother_id: UUID, day: date) -> str:
    status = await db.scalar(select(MotherProfile.pregnancy_status).where(MotherProfile.user_id == mother_id))
    # Do not ask about a baby when her profile says she is not pregnant.
    return topic_for(day, include_bonding=not (status or "").strip().lower().startswith("not pregnant"))


async def get_for_day(db: AsyncSession, mother_id: UUID, day: date) -> DailyCheckin | None:
    return await db.scalar(select(DailyCheckin).where(DailyCheckin.mother_id == mother_id, DailyCheckin.checkin_date == day))


async def history(db: AsyncSession, mother_id: UUID, day: date, days: int) -> dict[date, DailyCheckin]:
    rows = await db.scalars(
        select(DailyCheckin).where(
            DailyCheckin.mother_id == mother_id,
            DailyCheckin.checkin_date > day - timedelta(days=days),
            DailyCheckin.checkin_date <= day,
        )
    )
    return {row.checkin_date: row for row in rows}


def answered_scores(rows: dict[date, DailyCheckin]) -> dict[date, int]:
    return {d: row.score for d, row in rows.items() if row.score is not None}


def tip_for(topic: str, score: int | None) -> dict | None:
    """Source of the tip to show for a middling or low answer; the tip text itself is translated in the app."""
    if score is None or score > TIP_MAX_SCORE:
        return None
    chunk = next((c for c in get_knowledge_retriever().chunks if c.get("id") == TIP_SOURCES[topic]), None)
    if chunk is None:  # corpus rebuilt without this chunk: show no tip rather than an unsourced one
        return None
    # The app's own curated entries are single notes, so only the WHO/MoHFW documents have a real page number.
    page = None if chunk["id"].startswith("curated-") else int(chunk.get("page") or 0) or None
    return {"topic": topic, "title": chunk["title"], "publisher": chunk["publisher"], "page": page}


@dataclass
class _NoteCheck:
    language: str
    urgent_kind: str | None
    distress: str | None


async def _check_note(db: AsyncSession, note: str, language: str, forced_audio_lang: str | None) -> _NoteCheck:
    """The chat pipeline's safety steps, in the same order, using the engine's own services."""
    engine = AIChatEngine(db)
    lang = await engine.detect_reply_language(note, ui_language=language, forced_audio_lang=forced_audio_lang)
    english = note if lang == "en" else (await engine.gemini.translate_to_english(note, lang)) or note
    verdict = await assess_message_safety(note, english, engine.gemini)
    triage = triage_message(english)
    distress = (triage.matched or "distress_signal") if triage.level == TriageLevel.NEEDS_ATTENTION else None
    return _NoteCheck(lang, verdict.kind, distress)


async def _save(db: AsyncSession, mother: User, day: date, topic: str, **values) -> tuple[DailyCheckin, bool]:
    row = await get_for_day(db, mother.id, day)
    created = row is None
    if row is None:
        row = DailyCheckin(mother_id=mother.id, checkin_date=day, topic=topic, **values)
        try:
            async with db.begin_nested():
                db.add(row)
            return row, created
        except IntegrityError:  # a second tap or device saved today's row first: update that one
            row, created = await get_for_day(db, mother.id, day), False
            assert row is not None
    for key, value in values.items():
        setattr(row, key, value)
    return row, created


async def _require_today(db: AsyncSession, mother: User, topic: str) -> tuple[date, DailyCheckin | None]:
    day = today()
    existing = await get_for_day(db, mother.id, day)
    expected = existing.topic if existing else await topic_for_mother(db, mother.id, day)
    if topic != expected:
        raise CheckinError("Today's question has changed. Please refresh and try again.")
    return day, existing


async def submit(
    db: AsyncSession,
    mother: User,
    *,
    topic: str,
    score: int,
    note: str | None = None,
    note_source: str = "text",
    language: str = "en",
    forced_audio_lang: str | None = None,
) -> DailyCheckin:
    """Save (or edit) today's check-in, run its note through the safety gate, then update the trend."""
    day, _ = await _require_today(db, mother, topic)
    note = (note or "").strip() or None
    check = await _check_note(db, note, language, forced_audio_lang) if note else _NoteCheck(language, None, None)
    row, created = await _save(
        db,
        mother,
        day,
        topic,
        score=score,
        note=note,
        note_source=note_source if note else None,
        language=check.language,
        safety_kind=check.urgent_kind,
    )
    await db.flush()
    _audit(db, mother.id, "checkin.created" if created else "checkin.updated", f"/checkins/{row.id}", date=day.isoformat(), topic=topic)
    await db.commit()

    level = TriageLevel.URGENT if check.urgent_kind else TriageLevel.NEEDS_ATTENTION if check.distress else None
    row_id, mother_id = row.id, mother.id
    if level is not None:
        try:
            await escalate_from_chat(
                db,
                user=mother,
                level=level,
                kind=check.urgent_kind or check.distress or "",
                # The SMS excerpt goes to caregivers too, and check-in words are never shared with them.
                trigger_message="(daily check-in answer; text not included)",
            )
        except Exception as exc:
            logger.warning("Check-in escalation failed for user=%s: %s", mother_id, exc)
            await db.rollback()
            await db.refresh(mother)
    if check.urgent_kind:
        await raise_alert_safely(db, mother=mother, alert_type=check.urgent_kind, source="checkin")
    await _notify_low_trend_safely(db, mother_id, day)
    saved = await db.get(DailyCheckin, row_id, populate_existing=True)
    assert saved is not None
    await db.refresh(mother)
    return saved


async def skip(db: AsyncSession, mother: User, topic: str) -> None:
    """Record that she skipped today; an answer she already gave is kept."""
    day, existing = await _require_today(db, mother, topic)
    if existing is not None:
        return
    row, created = await _save(db, mother, day, topic)
    if created:
        await db.flush()
        _audit(db, mother.id, "checkin.skipped", f"/checkins/{row.id}", date=day.isoformat(), topic=topic)
    await db.commit()


# --- Quiet trend notices for doctors ---------------------------------------------------------------------


async def _trend_doctor_ids(db: AsyncSession, mother_id: UUID, doctor_id: UUID | None = None) -> set[UUID]:
    """Assigned doctors who may see her wellness data (same rule as the patient timeline)."""
    stmt = select(DoctorPatient.doctor_id).where(
        DoctorPatient.patient_id == mother_id, DoctorPatient.status == "active", DoctorPatient.deleted_at.is_(None)
    )
    if doctor_id is not None:
        stmt = stmt.where(DoctorPatient.doctor_id == doctor_id)
    doctors = set((await db.scalars(stmt)).all())
    hidden = await db.scalars(
        select(CareCircleAccess.requester_id).where(
            CareCircleAccess.user_id == mother_id,
            CareCircleAccess.status == "approved",
            CareCircleAccess.revoked_at.is_(None),
            CareCircleAccess.share_wellness_summary.is_(False),
        )
    )
    return doctors - set(hidden.all())


async def notify_low_trend(db: AsyncSession, mother_id: UUID, day: date) -> int:
    """Send each doctor at most one quiet notice per mother per week while the trend is low. Commits."""
    # Enough days for a streak that ends anywhere in the week.
    rows = await history(db, mother_id, day, WEEK_DAYS + LOW_STREAK_DAYS)
    reason = low_trend_reason(answered_scores(rows), day)
    if reason is None:
        return 0
    cutoff = datetime.now(timezone.utc) - NOTICE_COOLDOWN
    recent = set(
        (
            await db.scalars(
                select(CheckinTrendNotice.doctor_id).where(
                    CheckinTrendNotice.mother_id == mother_id, CheckinTrendNotice.created_at >= cutoff
                )
            )
        ).all()
    )
    doctors = await _trend_doctor_ids(db, mother_id) - recent
    for doctor_id in doctors:
        notice = CheckinTrendNotice(mother_id=mother_id, doctor_id=doctor_id, reason=reason)
        db.add(notice)
        await db.flush()
        _audit(
            db, mother_id, "checkin.trend_notified", f"/checkins/notices/{notice.id}", doctor_id=str(doctor_id), mother_id=str(mother_id)
        )
    await db.commit()
    return len(doctors)


async def _notify_low_trend_safely(db: AsyncSession, mother_id: UUID, day: date) -> None:
    try:
        await notify_low_trend(db, mother_id, day)
    except Exception as exc:  # pragma: no cover - defensive: her answer is already saved
        logger.warning("Check-in trend notice failed for mother=%s: %s", mother_id, exc)
        await db.rollback()


async def notices_for_doctor(db: AsyncSession, doctor: User, limit: int = 20) -> list[tuple[CheckinTrendNotice, User]]:
    rows = (
        await db.execute(
            select(CheckinTrendNotice, User)
            .join(User, User.id == CheckinTrendNotice.mother_id)
            .where(CheckinTrendNotice.doctor_id == doctor.id, User.is_active.is_(True))
            .order_by(CheckinTrendNotice.created_at.desc())
            .limit(limit)
        )
    ).all()
    # Consent and assignment are re-checked on every read, as for care alerts.
    return [(n, m) for n, m in rows if doctor.id in await _trend_doctor_ids(db, n.mother_id, doctor.id)]


async def open_notice(db: AsyncSession, doctor: User, notice_id: UUID) -> bool:
    notice = await db.get(CheckinTrendNotice, notice_id)
    if notice is None or notice.doctor_id != doctor.id or doctor.id not in await _trend_doctor_ids(db, notice.mother_id, doctor.id):
        return False
    if notice.opened_at is None:
        notice.opened_at = datetime.now(timezone.utc)
    _audit(db, doctor.id, "checkin.trend_opened", f"/checkins/notices/{notice.id}", mother_id=str(notice.mother_id))
    await db.commit()
    return True


# --- Doctor view -----------------------------------------------------------------------------------------


async def doctor_view(db: AsyncSession, mother_id: UUID, *, include_notes: bool) -> dict:
    day = today()
    rows = await history(db, mother_id, day, DOCTOR_DAYS)
    first = await db.scalar(
        select(DailyCheckin.checkin_date)
        .where(DailyCheckin.mother_id == mother_id, DailyCheckin.score.is_not(None))
        .order_by(DailyCheckin.checkin_date)
        .limit(1)
    )
    window = [day - timedelta(days=i) for i in range(DOCTOR_DAYS - 1, -1, -1)]
    scores = answered_scores(rows)
    return {
        "days": [
            {
                "date": d,
                "topic": rows[d].topic if d in scores else None,
                "score": scores.get(d),
                "note": rows[d].note if include_notes and d in scores else None,
            }
            for d in window
        ],
        # Days before her first check-in, and today while it is still open, are not "missed".
        "days_missed": sum(1 for d in window if first is not None and first <= d and d not in scores and d != day),
        "answered": len(scores),
        "low_trend": low_trend_reason(scores, day),
        "notes_shared": include_notes,
    }


async def trend_summary(view: dict) -> str | None:
    """Optional AI wording of the trend for the doctor. Only dates, topics and scores are sent, never her name or words."""
    gemini = GeminiService()
    if not gemini.is_configured or not view["answered"]:
        return None
    lines = "\n".join(f"{d['date']}: {d['topic']} {d['score']}/5" for d in view["days"] if d["score"] is not None)
    prompt = (
        "You are helping a doctor skim a mother's daily wellbeing check-ins. One question a day, tapped 1 (hard) to 5 (good); "
        "each day asks about a different topic.\n"
        f"{lines}\nDays missed: {view['days_missed']}\n\n"
        "In at most 3 short plain sentences in English, describe the pattern in these numbers. Do not diagnose, name a condition, "
        "suggest treatment or infer anything the numbers do not show. Say so if there is too little data."
    )
    try:
        return (await gemini.generate_strict(prompt, temperature=0.1)).strip() or None
    except Exception as exc:
        logger.warning("Check-in summary unavailable: %s", type(exc).__name__)
        return None


def emergency_text(row: DailyCheckin | None) -> str | None:
    return urgent_response(row.safety_kind, row.language) if row is not None and row.safety_kind else None
