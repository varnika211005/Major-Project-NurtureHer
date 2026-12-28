"""Live care-team alerts (E4): create, deliver and acknowledge pop-up alerts.

Triggers reuse existing signals only (nothing here decides what is risky):
- the chat safety gate's verdict kind ("urgent_medical" / "self_harm");
- an EPDS result at the scoring engine's HIGH level, or any non-zero answer to item 10 (self-harm).

Recipients:
- every doctor with an active DoctorPatient link: always;
- a caregiver only while the CareCircle link is approved, not revoked, and the mother shares the
  Emergency scope (plus the Wellness scope for depression alerts). Consent is checked both when an
  alert is raised and again when it is delivered, so revoking it stops caregiver alerts at once;
- the mother herself: a gentle "your care team has been notified" note, or a "call 112" note when there is
  nobody to notify;
- active admins, only when no doctor or caregiver may receive the alert (``unassigned``), so someone can
  follow up. This is re-checked on every read: once the mother has a care team, admins stop seeing it.

Every trigger alerts, every time: repeated triggers of the same type for the same mother within
GROUP_WINDOW are kept under one alert (the "case", with ``trigger_count``) for the record, but each new
trigger is saved as its own CareAlertEvent and re-arms the pop-up for every currently eligible recipient
(clears their acknowledgement, opening and delivery) and is audit-logged per recipient as ``care_alert.notified``. Nothing is ever suppressed.
After each commit the recipients' open live streams are woken (``care_alert_stream``).
Alerts never hold the trigger text. Every create/notify/deliver/open/acknowledge is audit-logged.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import UserRole
from app.models.audit import AuditLog
from app.models.care_alert import CareAlert, CareAlertEvent, CareAlertPreference, CareAlertRecipient
from app.models.carecircle import CareCircleAccess
from app.models.doctor import DoctorPatient
from app.models.enums import RiskLevel
from app.models.user import User
from app.services.care_alert_stream import broker

logger = logging.getLogger(__name__)

URGENT_MEDICAL = "urgent_medical"
SELF_HARM = "self_harm"
HIGH_DEPRESSION = "high_depression"
ALERT_TYPES = (URGENT_MEDICAL, SELF_HARM, HIGH_DEPRESSION)
GROUP_WINDOW = timedelta(minutes=30)
MAX_EVENTS_SHOWN = 20  # newest events returned per alert; all are kept in the database
EPDS_SELF_HARM_ITEM = 9  # zero-based index of EPDS question 10


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(value: datetime) -> datetime:
    # SQLite returns naive datetimes; treat them as UTC.
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def caregiver_may_receive(access: CareCircleAccess, alert_type: str) -> bool:
    if access.status != "approved" or access.revoked_at is not None or not access.share_emergency:
        return False
    if alert_type == HIGH_DEPRESSION:
        return bool(access.share_wellness_summary)
    return True


async def _doctor_ids(db: AsyncSession, mother_id: UUID) -> set[UUID]:
    rows = await db.scalars(
        select(DoctorPatient.doctor_id).where(
            DoctorPatient.patient_id == mother_id,
            DoctorPatient.status == "active",
            DoctorPatient.deleted_at.is_(None),
        )
    )
    return set(rows.all())


async def _caregiver_access(db: AsyncSession, mother_id: UUID, caregiver_id: UUID | None = None) -> list[CareCircleAccess]:
    stmt = (
        select(CareCircleAccess)
        .join(User, User.id == CareCircleAccess.requester_id)
        .where(CareCircleAccess.user_id == mother_id, User.role == UserRole.CAREGIVER, User.is_active.is_(True))
    )
    if caregiver_id is not None:
        stmt = stmt.where(CareCircleAccess.requester_id == caregiver_id)
    return list((await db.scalars(stmt)).all())


async def eligible_recipients(db: AsyncSession, mother_id: UUID, alert_type: str) -> dict[UUID, str]:
    recipients: dict[UUID, str] = {doctor_id: "doctor" for doctor_id in await _doctor_ids(db, mother_id)}
    for access in await _caregiver_access(db, mother_id):
        if caregiver_may_receive(access, alert_type):
            recipients.setdefault(access.requester_id, "caregiver")
    return recipients


async def _admin_ids(db: AsyncSession) -> set[UUID]:
    rows = await db.scalars(
        select(User.id).where(User.role == UserRole.ADMIN, User.is_active.is_(True), User.deleted_at.is_(None))
    )
    return set(rows.all())


def _audit(db: AsyncSession, actor_id: UUID | None, action: str, alert: CareAlert, **extra: str) -> None:
    db.add(
        AuditLog(
            user_id=actor_id,
            action=action,
            resource=f"/care-alerts/{alert.id}",
            metadata_json=json.dumps(
                {"alert_id": str(alert.id), "mother_id": str(alert.mother_id), "alert_type": alert.alert_type, **extra}
            ),
        )
    )


async def raise_alert(
    db: AsyncSession, *, mother: User, alert_type: str, source: str, chat_message_id: UUID | None = None
) -> CareAlert:
    """Save the trigger as an event of a new (or the current) care alert and notify its recipients. Commits.

    With no eligible doctor or caregiver the alert is still saved, marked unassigned, and shown to admins.
    """
    if alert_type not in ALERT_TYPES:
        raise ValueError(f"unknown alert type {alert_type!r}")
    recipients = await eligible_recipients(db, mother.id, alert_type)
    now = _now()
    existing = (
        await db.scalars(
            select(CareAlert)
            .where(
                CareAlert.mother_id == mother.id,
                CareAlert.alert_type == alert_type,
                CareAlert.last_triggered_at >= now - GROUP_WINDOW,
            )
            .order_by(CareAlert.last_triggered_at.desc())
        )
    ).first()
    if existing is not None:
        existing.trigger_count += 1
        existing.last_triggered_at = now
        existing.unassigned = not recipients
        alert = existing
        _audit(db, mother.id, "care_alert.grouped", alert, source=source, trigger_count=str(alert.trigger_count))
    else:
        alert = CareAlert(
            mother_id=mother.id,
            alert_type=alert_type,
            source=source,
            unassigned=not recipients,
            created_at=now,
            last_triggered_at=now,
        )
        db.add(alert)
        await db.flush()
        _audit(db, mother.id, "care_alert.created", alert, source=source, recipients=str(len(recipients)))
    db.add(CareAlertEvent(alert_id=alert.id, source=source, chat_message_id=chat_message_id, created_at=now))
    existing_rows = {
        r.recipient_id: r for r in (await db.scalars(select(CareAlertRecipient).where(CareAlertRecipient.alert_id == alert.id))).all()
    }
    targets = dict(recipients)
    if not recipients:
        logger.warning("Care alert %s is unassigned: no eligible doctor or caregiver, showing it to admins", alert.id)
        targets.update({admin_id: "admin" for admin_id in await _admin_ids(db)})
    targets[mother.id] = "mother"
    count = str(alert.trigger_count)
    for recipient_id, role in targets.items():
        row = existing_rows.get(recipient_id)
        if row is None:
            # Newly eligible recipients (e.g. consent granted since the case opened) join it from now on.
            db.add(CareAlertRecipient(alert_id=alert.id, recipient_id=recipient_id, recipient_role=role, created_at=now))
            if role != "mother":
                _audit(db, mother.id, "care_alert.recipient_added", alert, recipient_id=str(recipient_id), recipient_role=role)
        else:
            # Re-arm: a new trigger always means a new pop-up and alarm, even if the last one was acknowledged.
            row.recipient_role = role
            row.acknowledged_at = None
            row.opened_at = None
            row.delivered_at = None
        _audit(db, mother.id, "care_alert.notified", alert, recipient_id=str(recipient_id), recipient_role=role, trigger_count=count)
    await db.commit()
    broker.publish(targets.keys())
    return alert


async def raise_alert_safely(
    db: AsyncSession, *, mother: User, alert_type: str, source: str, chat_message_id: UUID | None = None
) -> None:
    """Never let alerting break the caller (chat reply / EPDS submission)."""
    try:
        await raise_alert(db, mother=mother, alert_type=alert_type, source=source, chat_message_id=chat_message_id)
    except Exception as exc:  # pragma: no cover - defensive
        logger.warning("Care alert failed for mother=%s type=%s: %s", mother.id, alert_type, exc)
        await db.rollback()


def epds_alert_type(answers: list[int], risk: RiskLevel) -> str | None:
    """Map an EPDS submission to an alert type using the existing scoring outcome."""
    if len(answers) > EPDS_SELF_HARM_ITEM and answers[EPDS_SELF_HARM_ITEM] > 0:
        return SELF_HARM
    if risk == RiskLevel.HIGH:
        return HIGH_DEPRESSION
    return None


@dataclass
class AlertEventView:
    id: UUID
    source: str
    created_at: datetime


@dataclass
class AlertView:
    id: UUID
    alert_type: str
    created_at: datetime
    last_triggered_at: datetime
    trigger_count: int
    mother_id: UUID
    mother_name: str
    recipient_role: str
    unassigned: bool
    delivered_at: datetime | None
    opened_at: datetime | None
    acknowledged_at: datetime | None
    events: list[AlertEventView]


async def _still_allowed(db: AsyncSession, user: User, rec: CareAlertRecipient, alert: CareAlert) -> bool:
    if rec.recipient_role == "mother":
        return user.id == alert.mother_id
    if rec.recipient_role == "doctor":
        return user.id in await _doctor_ids(db, alert.mother_id)
    if rec.recipient_role == "caregiver":
        rows = await _caregiver_access(db, alert.mother_id, user.id)
        return any(caregiver_may_receive(a, alert.alert_type) for a in rows)
    if rec.recipient_role == "admin":
        return (
            user.role == UserRole.ADMIN
            and alert.unassigned
            and not await eligible_recipients(db, alert.mother_id, alert.alert_type)
        )
    return False


async def _events_by_alert(db: AsyncSession, alert_ids: list[UUID]) -> dict[UUID, list[AlertEventView]]:
    grouped: dict[UUID, list[AlertEventView]] = {alert_id: [] for alert_id in alert_ids}
    if not alert_ids:
        return grouped
    rows = await db.scalars(
        select(CareAlertEvent).where(CareAlertEvent.alert_id.in_(alert_ids)).order_by(CareAlertEvent.created_at.desc())
    )
    for event in rows:
        if len(grouped[event.alert_id]) < MAX_EVENTS_SHOWN:
            grouped[event.alert_id].append(AlertEventView(id=event.id, source=event.source, created_at=_aware(event.created_at)))
    return grouped


async def list_for_user(db: AsyncSession, user: User, limit: int = 30) -> list[AlertView]:
    """The user's alerts, newest first; marks undelivered ones delivered (audit-logged)."""
    rows = (
        await db.execute(
            select(CareAlertRecipient, CareAlert, User)
            .join(CareAlert, CareAlert.id == CareAlertRecipient.alert_id)
            .join(User, User.id == CareAlert.mother_id)
            .where(CareAlertRecipient.recipient_id == user.id)
            .order_by(CareAlert.last_triggered_at.desc())
            .limit(limit)
        )
    ).all()
    events = await _events_by_alert(db, [alert.id for _, alert, _ in rows])
    views: list[AlertView] = []
    now = _now()
    changed = False
    for rec, alert, mother in rows:
        if not await _still_allowed(db, user, rec, alert):
            continue
        if rec.delivered_at is None:
            rec.delivered_at = now
            _audit(db, user.id, "care_alert.delivered", alert, recipient_role=rec.recipient_role)
            changed = True
        views.append(
            AlertView(
                id=alert.id,
                alert_type=alert.alert_type,
                created_at=_aware(alert.created_at),
                last_triggered_at=_aware(alert.last_triggered_at),
                trigger_count=alert.trigger_count,
                mother_id=alert.mother_id,
                mother_name=mother.name,
                recipient_role=rec.recipient_role,
                unassigned=alert.unassigned,
                delivered_at=_aware(rec.delivered_at),
                opened_at=_aware(rec.opened_at) if rec.opened_at else None,
                acknowledged_at=_aware(rec.acknowledged_at) if rec.acknowledged_at else None,
                events=events[alert.id],
            )
        )
    if changed:
        await db.commit()
    return views


async def _visible_recipient(
    db: AsyncSession, user: User, alert_id: UUID
) -> tuple[CareAlertRecipient, CareAlert] | None:
    row = (
        await db.execute(
            select(CareAlertRecipient, CareAlert)
            .join(CareAlert, CareAlert.id == CareAlertRecipient.alert_id)
            .where(CareAlertRecipient.alert_id == alert_id, CareAlertRecipient.recipient_id == user.id)
        )
    ).first()
    if row is None or not await _still_allowed(db, user, row[0], row[1]):
        return None
    return row[0], row[1]


async def mark_opened(db: AsyncSession, user: User, alert_id: UUID) -> bool:
    """Log that this person opened the alert. ``opened_at`` keeps the first time since the latest trigger;
    the audit log keeps every opening."""
    found = await _visible_recipient(db, user, alert_id)
    if found is None:
        return False
    rec, alert = found
    if rec.opened_at is None:
        rec.opened_at = _now()
    _audit(db, user.id, "care_alert.opened", alert, recipient_role=rec.recipient_role)
    await db.commit()
    return True


async def acknowledge(db: AsyncSession, user: User, alert_id: UUID) -> bool:
    found = await _visible_recipient(db, user, alert_id)
    if found is None:
        return False
    rec, alert = found
    if rec.acknowledged_at is None:
        rec.acknowledged_at = _now()
        _audit(db, user.id, "care_alert.acknowledged", alert, recipient_role=rec.recipient_role)
        await db.commit()
    return True


async def get_sound_enabled(db: AsyncSession, user: User) -> bool:
    pref = await db.scalar(select(CareAlertPreference).where(CareAlertPreference.user_id == user.id))
    return True if pref is None else bool(pref.sound_enabled)


async def set_sound_enabled(db: AsyncSession, user: User, enabled: bool) -> bool:
    pref = await db.scalar(select(CareAlertPreference).where(CareAlertPreference.user_id == user.id))
    if pref is None:
        db.add(CareAlertPreference(user_id=user.id, sound_enabled=enabled))
    else:
        pref.sound_enabled = enabled
    await db.commit()
    return enabled
