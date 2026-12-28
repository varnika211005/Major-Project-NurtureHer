"""Gentle daily check-ins: one short question a day, answered on a 5-point tap scale.

A check-in is not a diagnosis and never replaces the EPDS. A row with ``score`` NULL means she skipped that
day. CheckinTrendNotice is the quiet note a doctor gets about a low trend; it is separate from emergency
alerts (``care_alerts``) and never makes a sound.
"""

import uuid
from datetime import date, datetime, timezone

from sqlalchemy import Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


class DailyCheckin(Base):
    __tablename__ = "daily_checkins"
    __table_args__ = (UniqueConstraint("mother_id", "checkin_date", name="uq_daily_checkin_mother_day"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    mother_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    checkin_date: Mapped[date] = mapped_column(Date, nullable=False)
    topic: Mapped[str] = mapped_column(String(32), nullable=False)
    score: Mapped[int | None] = mapped_column(Integer, nullable=True)  # 1 (hard) .. 5 (good); NULL = skipped
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    note_source: Mapped[str | None] = mapped_column(String(16), nullable=True)  # text, voice
    language: Mapped[str] = mapped_column(String(16), default="en", nullable=False)
    # The safety gate's verdict on the note, so a page reload still shows the emergency template.
    safety_kind: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


class CheckinTrendNotice(Base):
    __tablename__ = "checkin_trend_notices"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    mother_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    doctor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    reason: Mapped[str] = mapped_column(String(32), nullable=False)  # low_streak, low_average
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
