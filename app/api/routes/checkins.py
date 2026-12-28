"""Daily check-ins: the mother's question of the day, quiet trend notices for doctors, and the caregiver's
"how to help today" theme. The doctor's per-patient view is under ``/doctor/patients/{id}/checkins``."""

from datetime import date, datetime, timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_roles
from app.core.database import get_db
from app.core.security import UserRole
from app.models.carecircle import CareCircleAccess
from app.models.user import User
from app.services import checkins
from app.services.voice_service import VoiceService

router = APIRouter(prefix="/checkins", tags=["Daily check-ins"])
mother_only = Depends(require_roles(UserRole.MOTHER))
doctor_only = Depends(require_roles(UserRole.DOCTOR))
caregiver_only = Depends(require_roles(UserRole.CAREGIVER))
MAX_VOICE_BYTES = 10 * 1024 * 1024

Topic = Literal["sleep", "energy", "mood", "support", "bonding", "appetite", "worry"]


class CheckinSubmit(BaseModel):
    topic: Topic
    score: int = Field(ge=1, le=5)
    note: str | None = Field(default=None, max_length=1000)
    language: str = Field(default="en", min_length=2, max_length=16)


class CheckinSkip(BaseModel):
    topic: Topic


class CheckinTip(BaseModel):
    topic: Topic
    title: str
    publisher: str
    page: int | None


class CheckinDay(BaseModel):
    date: date
    topic: Topic | None
    score: int | None


class CheckinToday(BaseModel):
    date: date
    topic: Topic
    status: Literal["pending", "answered", "skipped"]
    score: int | None
    note: str | None
    week: list[CheckinDay]
    suggest_epds: bool
    tip: CheckinTip | None
    # The approved emergency template, when the safety gate found her answer urgent.
    emergency_message: str | None


class TrendNoticeRead(BaseModel):
    id: UUID
    mother_id: UUID
    mother_name: str
    reason: Literal["low_streak", "low_average"]
    created_at: datetime
    opened_at: datetime | None


class CaregiverHelp(BaseModel):
    topic: Topic


async def _today(db: AsyncSession, mother: User) -> CheckinToday:
    day = checkins.today()
    rows = await checkins.history(db, mother.id, day, checkins.WEEK_DAYS + checkins.LOW_STREAK_DAYS)
    scores = checkins.answered_scores(rows)
    row = rows.get(day)
    topic = row.topic if row else await checkins.topic_for_mother(db, mother.id, day)
    emergency = checkins.emergency_text(row)
    week = [day - timedelta(days=i) for i in range(checkins.WEEK_DAYS - 1, -1, -1)]
    return CheckinToday(
        date=day,
        topic=topic,
        status="pending" if row is None else "skipped" if row.score is None else "answered",
        score=row.score if row else None,
        note=row.note if row else None,
        week=[CheckinDay(date=d, topic=rows[d].topic if d in scores else None, score=scores.get(d)) for d in week],
        suggest_epds=checkins.low_trend_reason(scores, day) is not None,
        tip=None if emergency else checkins.tip_for(topic, row.score if row else None),
        emergency_message=emergency,
    )


@router.get("/today", response_model=CheckinToday)
async def get_today(mother: User = mother_only, db: AsyncSession = Depends(get_db)):
    return await _today(db, mother)


async def _submit(db: AsyncSession, mother: User, **answer) -> CheckinToday:
    try:
        await checkins.submit(db, mother, **answer)
    except checkins.CheckinError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    return await _today(db, mother)


@router.put("/today", response_model=CheckinToday)
async def put_today(payload: CheckinSubmit, mother: User = mother_only, db: AsyncSession = Depends(get_db)):
    """Answer today's question, or edit today's answer."""
    return await _submit(db, mother, topic=payload.topic, score=payload.score, note=payload.note, language=payload.language)


@router.post("/today/voice", response_model=CheckinToday)
async def post_today_voice(
    topic: Topic = Query(),
    score: int = Query(ge=1, le=5),
    language: str = Query(default="en", min_length=2, max_length=16),
    file: UploadFile = File(...),
    mother: User = mother_only,
    db: AsyncSession = Depends(get_db),
):
    """Answer with a voice note: transcribed by the existing speech-to-text, then treated exactly like text."""
    content = await file.read(MAX_VOICE_BYTES + 1)
    if len(content) > MAX_VOICE_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Voice note is too long")
    try:
        transcript, detected = await VoiceService().transcribe_with_language(
            content, language, mime_type=file.content_type or "audio/webm"
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    return await _submit(
        db, mother, topic=topic, score=score, note=transcript, note_source="voice", language=detected, forced_audio_lang=detected
    )


@router.post("/today/skip", response_model=CheckinToday)
async def skip_today(payload: CheckinSkip, mother: User = mother_only, db: AsyncSession = Depends(get_db)):
    try:
        await checkins.skip(db, mother, payload.topic)
    except checkins.CheckinError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    return await _today(db, mother)


@router.get("/notices", response_model=list[TrendNoticeRead])
async def list_notices(doctor: User = doctor_only, db: AsyncSession = Depends(get_db)):
    """Quiet, low-priority "check-in trend" notices. Never part of the emergency alert stream."""
    return [
        TrendNoticeRead(
            id=n.id,
            mother_id=n.mother_id,
            mother_name=m.name,
            reason=n.reason,
            created_at=checkins.aware(n.created_at),
            opened_at=checkins.aware(n.opened_at) if n.opened_at else None,
        )
        for n, m in await checkins.notices_for_doctor(db, doctor)
    ]


@router.post("/notices/{notice_id}/open", status_code=status.HTTP_204_NO_CONTENT)
async def open_notice(notice_id: UUID, doctor: User = doctor_only, db: AsyncSession = Depends(get_db)):
    if not await checkins.open_notice(db, doctor, notice_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notice not found")


@router.get("/caregiver/{access_id}", response_model=CaregiverHelp)
async def caregiver_help(access_id: UUID, caregiver: User = caregiver_only, db: AsyncSession = Depends(get_db)):
    """Today's theme for "How to help her today". Needs the Wellness scope.

    Returns only the question of the day, whether or not she answered, so it reveals nothing about her answer.
    """
    access = await db.scalar(
        select(CareCircleAccess).where(CareCircleAccess.id == access_id, CareCircleAccess.requester_id == caregiver.id)
    )
    if access is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Connection not found")
    if access.status != "approved" or access.revoked_at is not None or not access.share_wellness_summary:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Wellness sharing is not consented")
    day = checkins.today()
    row = await checkins.get_for_day(db, access.user_id, day)
    return CaregiverHelp(topic=row.topic if row else await checkins.topic_for_mother(db, access.user_id, day))
