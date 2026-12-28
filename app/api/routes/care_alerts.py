"""Live care-team alert routes (E4): pushed over Server-Sent Events, with polling as the fallback.

Alerts only ever carry the type, times and the mother's name; never chat text. Admins can use these routes
but only receive unassigned alerts (mothers with no doctor or consented caregiver to notify).
"""

from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_roles
from app.core.database import AsyncSessionLocal, get_db
from app.core.security import UserRole
from app.models.user import User
from app.services import care_alerts
from app.services.care_alert_stream import event_stream

router = APIRouter(prefix="/care-alerts", tags=["Care-team alerts"])
participant = Depends(require_roles(UserRole.MOTHER, UserRole.DOCTOR, UserRole.CAREGIVER, UserRole.ADMIN))


class CareAlertEventRead(BaseModel):
    id: UUID
    source: str
    created_at: datetime


class CareAlertRead(BaseModel):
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
    events: list[CareAlertEventRead]


class CareAlertList(BaseModel):
    alerts: list[CareAlertRead]
    unread_count: int
    sound_enabled: bool


class CareAlertPreferences(BaseModel):
    sound_enabled: bool


@router.get("", response_model=CareAlertList)
async def list_alerts(
    limit: int = Query(default=30, ge=1, le=100),
    user: User = participant,
    db: AsyncSession = Depends(get_db),
):
    return await _alert_list(db, user, limit)


async def _alert_list(db: AsyncSession, user: User, limit: int = 30) -> CareAlertList:
    views = await care_alerts.list_for_user(db, user, limit)
    alerts = [CareAlertRead.model_validate(v, from_attributes=True) for v in views]
    return CareAlertList(
        alerts=alerts,
        unread_count=sum(1 for a in alerts if a.acknowledged_at is None),
        sound_enabled=await care_alerts.get_sound_enabled(db, user),
    )


def _signature(payload: CareAlertList) -> str:
    # What the client reacts to; delivered_at is left out so marking delivery does not re-send.
    parts = [f"{a.id}:{a.trigger_count}:{a.acknowledged_at is not None}:{a.opened_at is not None}:{a.unassigned}" for a in payload.alerts]
    return f"{payload.sound_enabled}|" + ",".join(parts)


def alert_snapshot(user: User, session_factory=AsyncSessionLocal):
    async def snapshot() -> tuple[str, str]:
        async with session_factory() as db:
            payload = await _alert_list(db, user)
        return _signature(payload), payload.model_dump_json()

    return snapshot


@router.get(
    "/stream",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {}}, "description": "Server-Sent Events: `alerts` events carry a CareAlertList"}},
)
async def stream_alerts(request: Request, user: User = participant):
    """Live alert stream for the signed-in user (Bearer token, same roles as the list)."""
    return StreamingResponse(
        event_stream(user.id, alert_snapshot(user), request.is_disconnected),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", "Connection": "keep-alive"},
    )


@router.post("/{alert_id}/open", status_code=status.HTTP_204_NO_CONTENT)
async def open_alert(alert_id: UUID, user: User = participant, db: AsyncSession = Depends(get_db)):
    """Record that the signed-in user opened this alert (every opening is audit-logged)."""
    if not await care_alerts.mark_opened(db, user, alert_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alert not found")


@router.post("/{alert_id}/acknowledge", status_code=status.HTTP_204_NO_CONTENT)
async def acknowledge_alert(alert_id: UUID, user: User = participant, db: AsyncSession = Depends(get_db)):
    if not await care_alerts.acknowledge(db, user, alert_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alert not found")


@router.get("/preferences", response_model=CareAlertPreferences)
async def get_preferences(user: User = participant, db: AsyncSession = Depends(get_db)):
    return CareAlertPreferences(sound_enabled=await care_alerts.get_sound_enabled(db, user))


@router.put("/preferences", response_model=CareAlertPreferences)
async def put_preferences(payload: CareAlertPreferences, user: User = participant, db: AsyncSession = Depends(get_db)):
    return CareAlertPreferences(sound_enabled=await care_alerts.set_sound_enabled(db, user, payload.sound_enabled))
