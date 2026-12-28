"""Live care-team alerts (E4).

A CareAlert is one high-risk event for a mother (urgent chat message, self-harm signal or high EPDS
result). Repeated triggers of the same type within the grouping window bump ``trigger_count`` on the
same alert instead of creating a new one. Each recipient (assigned doctor, consented caregiver, and the
mother herself for the gentle "care team notified" note) gets one CareAlertRecipient row that records
delivery, opening and acknowledgement. Every single trigger is also kept as a CareAlertEvent. When nobody on
a care team may receive the alert it is marked ``unassigned`` and goes to the admins instead.
The trigger text is never stored here; an event only links to its chat message.
"""

import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, UniqueConstraint, false
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


def _now() -> datetime:
    return datetime.now(timezone.utc)


class CareAlert(Base):
    __tablename__ = "care_alerts"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    mother_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    alert_type: Mapped[str] = mapped_column(String(32), nullable=False)  # urgent_medical, self_harm, high_depression
    source: Mapped[str] = mapped_column(String(32), nullable=False)  # chat, epds, checkin, journal
    trigger_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    # True when the latest trigger found no doctor or consented caregiver to notify.
    unassigned: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false(), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    last_triggered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


class CareAlertEvent(Base):
    """One emergency trigger (one urgent chat message or one high-risk EPDS result)."""

    __tablename__ = "care_alert_events"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    alert_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("care_alerts.id", ondelete="CASCADE"), index=True, nullable=False)
    source: Mapped[str] = mapped_column(String(32), nullable=False)  # chat, epds, checkin, journal
    chat_message_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("chat_messages.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)


class CareAlertRecipient(Base):
    __tablename__ = "care_alert_recipients"
    __table_args__ = (UniqueConstraint("alert_id", "recipient_id", name="uq_care_alert_recipient"),)

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    alert_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("care_alerts.id", ondelete="CASCADE"), index=True, nullable=False)
    recipient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    recipient_role: Mapped[str] = mapped_column(String(32), nullable=False)  # doctor, caregiver, mother, admin
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, nullable=False)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class CareAlertPreference(Base):
    __tablename__ = "care_alert_preferences"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), unique=True, index=True, nullable=False
    )
    sound_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
