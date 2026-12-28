"""Direct messaging between a mother, her assigned doctor(s) and her CareCircle caregiver(s) (E3).

Conversations per mother:
- ``care_team``: mother + every actively assigned doctor + every caregiver with an approved,
  unrevoked CareCircle link.
- ``mother_doctor`` (pair key ``doctor:<id>``): mother + that doctor. Caregivers never see it.
- ``mother_caregiver`` (pair key ``caregiver:<id>``): mother + that caregiver. Doctors never see it.

Who may read or send is decided from the live DoctorPatient / CareCircleAccess rows on every
request, so ending care or revoking consent removes access at once. Participant rows hold read
state and membership history; changes to them are written to the audit log. Messages never go
through the AI pipeline.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import UserRole
from app.models.audit import AuditLog
from app.models.carecircle import CareCircleAccess
from app.models.doctor import DoctorPatient
from app.models.messaging import Conversation, ConversationParticipant, DirectMessage
from app.models.user import User

CARE_TEAM = "care_team"
MOTHER_DOCTOR = "mother_doctor"
MOTHER_CAREGIVER = "mother_caregiver"
MAX_MESSAGE_LENGTH = 2000
MESSAGE_PAGE_SIZE = 200


@dataclass
class CareRelationships:
    doctor_ids: set[UUID] = field(default_factory=set)
    caregiver_ids: set[UUID] = field(default_factory=set)

    @property
    def has_team(self) -> bool:
        return bool(self.doctor_ids or self.caregiver_ids)


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def care_relationships(db: AsyncSession, mother_id: UUID) -> CareRelationships:
    doctor_ids = set(
        (
            await db.scalars(
                select(DoctorPatient.doctor_id).where(
                    DoctorPatient.patient_id == mother_id,
                    DoctorPatient.status == "active",
                    DoctorPatient.deleted_at.is_(None),
                )
            )
        ).all()
    )
    caregiver_ids = set(
        (
            await db.scalars(
                select(CareCircleAccess.requester_id)
                .join(User, User.id == CareCircleAccess.requester_id)
                .where(
                    CareCircleAccess.user_id == mother_id,
                    CareCircleAccess.status == "approved",
                    CareCircleAccess.revoked_at.is_(None),
                    User.role == UserRole.CAREGIVER,
                )
            )
        ).all()
    )
    return CareRelationships(doctor_ids=doctor_ids, caregiver_ids=caregiver_ids)


def _desired_members(conv: Conversation, rel: CareRelationships) -> set[UUID]:
    members = {conv.mother_id}
    if conv.kind == CARE_TEAM:
        members |= rel.doctor_ids | rel.caregiver_ids
    elif conv.kind == MOTHER_DOCTOR and conv.doctor_id in rel.doctor_ids:
        members.add(conv.doctor_id)
    elif conv.kind == MOTHER_CAREGIVER and conv.caregiver_id in rel.caregiver_ids:
        members.add(conv.caregiver_id)
    return members


def is_live(conv: Conversation, rel: CareRelationships) -> bool:
    """A conversation is usable only while the relationship behind it exists."""
    if conv.kind == CARE_TEAM:
        return rel.has_team
    if conv.kind == MOTHER_DOCTOR:
        return conv.doctor_id in rel.doctor_ids
    if conv.kind == MOTHER_CAREGIVER:
        return conv.caregiver_id in rel.caregiver_ids
    return False


def can_access(user: User, conv: Conversation, rel: CareRelationships) -> bool:
    if not is_live(conv, rel):
        return False
    if user.role == UserRole.MOTHER:
        return user.id == conv.mother_id
    if user.role == UserRole.DOCTOR:
        if user.id not in rel.doctor_ids:
            return False
        return conv.kind == CARE_TEAM or (conv.kind == MOTHER_DOCTOR and conv.doctor_id == user.id)
    if user.role == UserRole.CAREGIVER:
        if user.id not in rel.caregiver_ids:
            return False
        return conv.kind == CARE_TEAM or (conv.kind == MOTHER_CAREGIVER and conv.caregiver_id == user.id)
    return False


def _audit(db: AsyncSession, actor_id: UUID | None, action: str, conv: Conversation, **extra: str) -> None:
    db.add(
        AuditLog(
            user_id=actor_id,
            action=action,
            resource=f"/messages/conversations/{conv.id}",
            metadata_json=json.dumps(
                {"conversation_id": str(conv.id), "mother_id": str(conv.mother_id), "kind": conv.kind, **extra}
            ),
        )
    )


async def sync_mother_conversations(
    db: AsyncSession, mother_id: UUID, actor_id: UUID | None = None
) -> tuple[CareRelationships, list[Conversation]]:
    """Create missing conversations for live relationships and bring membership in line with them.

    Idempotent; the caller commits. Returns the relationships and all of the mother's conversations.
    """
    rel = await care_relationships(db, mother_id)
    convs = list((await db.scalars(select(Conversation).where(Conversation.mother_id == mother_id))).all())
    by_key = {c.pair_key: c for c in convs}

    wanted: list[tuple[str, str, UUID | None, UUID | None]] = []
    if rel.has_team:
        wanted.append((CARE_TEAM, CARE_TEAM, None, None))
    wanted += [(f"doctor:{d}", MOTHER_DOCTOR, d, None) for d in sorted(rel.doctor_ids, key=str)]
    wanted += [(f"caregiver:{c}", MOTHER_CAREGIVER, None, c) for c in sorted(rel.caregiver_ids, key=str)]
    for key, kind, doctor_id, caregiver_id in wanted:
        if key in by_key:
            continue
        conv = Conversation(mother_id=mother_id, kind=kind, pair_key=key, doctor_id=doctor_id, caregiver_id=caregiver_id)
        db.add(conv)
        await db.flush()
        _audit(db, actor_id, "DM_CONVERSATION_CREATED", conv)
        by_key[key] = conv
        convs.append(conv)

    if not convs:
        return rel, convs

    participants = (
        await db.scalars(
            select(ConversationParticipant).where(ConversationParticipant.conversation_id.in_([c.id for c in convs]))
        )
    ).all()
    existing: dict[tuple[UUID, UUID], ConversationParticipant] = {(p.conversation_id, p.user_id): p for p in participants}

    for conv in convs:
        desired = _desired_members(conv, rel)
        for user_id in desired:
            part = existing.get((conv.id, user_id))
            if part is None:
                db.add(ConversationParticipant(conversation_id=conv.id, user_id=user_id, is_active=True))
                _audit(db, actor_id, "DM_MEMBER_ADDED", conv, member_id=str(user_id))
            elif not part.is_active:
                part.is_active = True
                part.left_at = None
                part.joined_at = _now()
                _audit(db, actor_id, "DM_MEMBER_ADDED", conv, member_id=str(user_id))
        for (conv_id, user_id), part in existing.items():
            if conv_id == conv.id and part.is_active and user_id not in desired:
                part.is_active = False
                part.left_at = _now()
                _audit(db, actor_id, "DM_MEMBER_REMOVED", conv, member_id=str(user_id))
    await db.flush()
    return rel, convs


async def mother_ids_for_user(db: AsyncSession, user: User) -> list[UUID]:
    if user.role == UserRole.MOTHER:
        return [user.id]
    if user.role == UserRole.DOCTOR:
        rows = await db.scalars(
            select(DoctorPatient.patient_id).where(
                DoctorPatient.doctor_id == user.id,
                DoctorPatient.status == "active",
                DoctorPatient.deleted_at.is_(None),
            )
        )
        return list(dict.fromkeys(rows.all()))
    if user.role == UserRole.CAREGIVER:
        rows = await db.scalars(
            select(CareCircleAccess.user_id).where(
                CareCircleAccess.requester_id == user.id,
                CareCircleAccess.status == "approved",
                CareCircleAccess.revoked_at.is_(None),
            )
        )
        return list(dict.fromkeys(rows.all()))
    return []


async def _unread_count(db: AsyncSession, conv_id: UUID, user_id: UUID) -> int:
    last_read = await db.scalar(
        select(ConversationParticipant.last_read_at).where(
            ConversationParticipant.conversation_id == conv_id, ConversationParticipant.user_id == user_id
        )
    )
    stmt = select(func.count(DirectMessage.id)).where(
        DirectMessage.conversation_id == conv_id,
        or_(DirectMessage.sender_id.is_(None), DirectMessage.sender_id != user_id),
    )
    if last_read is not None:
        stmt = stmt.where(DirectMessage.created_at > last_read)
    return int(await db.scalar(stmt) or 0)


async def _names(db: AsyncSession, ids: set[UUID]) -> dict[UUID, User]:
    if not ids:
        return {}
    users = (await db.scalars(select(User).where(User.id.in_(ids)))).all()
    return {u.id: u for u in users}


def _role(user: User | None) -> str | None:
    if user is None:
        return None
    return user.role.value if hasattr(user.role, "value") else str(user.role)


async def list_conversations(db: AsyncSession, user: User) -> list[dict]:
    items: list[tuple[Conversation, CareRelationships]] = []
    for mother_id in await mother_ids_for_user(db, user):
        rel, convs = await sync_mother_conversations(db, mother_id, actor_id=user.id)
        items += [(c, rel) for c in convs if can_access(user, c, rel)]
    await db.commit()

    user_ids: set[UUID] = set()
    for conv, rel in items:
        user_ids |= _desired_members(conv, rel)
    people = await _names(db, user_ids)

    order = {CARE_TEAM: 0, MOTHER_DOCTOR: 1, MOTHER_CAREGIVER: 2}
    result = []
    for conv, rel in items:
        last = await db.scalar(
            select(DirectMessage)
            .where(DirectMessage.conversation_id == conv.id)
            .order_by(DirectMessage.created_at.desc())
            .limit(1)
        )
        members = [
            {"id": str(uid), "name": people[uid].name, "role": _role(people[uid])}
            for uid in sorted(_desired_members(conv, rel), key=str)
            if uid in people
        ]
        mother = people.get(conv.mother_id)
        doctor = people.get(conv.doctor_id) if conv.doctor_id else None
        caregiver = people.get(conv.caregiver_id) if conv.caregiver_id else None
        result.append(
            {
                "id": str(conv.id),
                "kind": conv.kind,
                "mother_id": str(conv.mother_id),
                "mother_name": mother.name if mother else None,
                "doctor_id": str(conv.doctor_id) if conv.doctor_id else None,
                "doctor_name": doctor.name if doctor else None,
                "caregiver_id": str(conv.caregiver_id) if conv.caregiver_id else None,
                "caregiver_name": caregiver.name if caregiver else None,
                "members": members,
                "unread_count": await _unread_count(db, conv.id, user.id),
                "last_message": (
                    {"body": last.body[:140], "created_at": last.created_at.isoformat(), "sender_id": str(last.sender_id)}
                    if last
                    else None
                ),
            }
        )
    result.sort(key=lambda c: (c["mother_name"] or "", order.get(c["kind"], 9)))
    return result


async def get_accessible_conversation(db: AsyncSession, user: User, conversation_id: UUID) -> Conversation | None:
    conv = await db.get(Conversation, conversation_id)
    if conv is None or conv.deleted_at is not None:
        return None
    rel, _ = await sync_mother_conversations(db, conv.mother_id, actor_id=user.id)
    return conv if can_access(user, conv, rel) else None


async def _mark_read(db: AsyncSession, conv_id: UUID, user_id: UUID, at: datetime) -> None:
    part = await db.scalar(
        select(ConversationParticipant).where(
            and_(ConversationParticipant.conversation_id == conv_id, ConversationParticipant.user_id == user_id)
        )
    )
    if part is not None:
        part.last_read_at = at


async def read_messages(db: AsyncSession, user: User, conv: Conversation) -> list[dict]:
    rows = list(
        (
            await db.scalars(
                select(DirectMessage)
                .where(DirectMessage.conversation_id == conv.id)
                .order_by(DirectMessage.created_at.desc())
                .limit(MESSAGE_PAGE_SIZE)
            )
        ).all()
    )
    rows.reverse()
    if rows:
        await _mark_read(db, conv.id, user.id, rows[-1].created_at)
    await db.commit()
    people = await _names(db, {m.sender_id for m in rows if m.sender_id})
    return [_serialize(m, people.get(m.sender_id) if m.sender_id else None, user) for m in rows]


async def send_message(db: AsyncSession, user: User, conv: Conversation, body: str) -> dict:
    message = DirectMessage(conversation_id=conv.id, sender_id=user.id, body=body, created_at=_now())
    db.add(message)
    await db.flush()
    await _mark_read(db, conv.id, user.id, message.created_at)
    await db.commit()
    return _serialize(message, user, user)


def _serialize(message: DirectMessage, sender: User | None, viewer: User) -> dict:
    return {
        "id": str(message.id),
        "conversation_id": str(message.conversation_id),
        "sender_id": str(message.sender_id) if message.sender_id else None,
        "sender_name": sender.name if sender else None,
        "sender_role": _role(sender),
        "body": message.body,
        "created_at": message.created_at.isoformat(),
        "is_mine": message.sender_id == viewer.id,
    }
