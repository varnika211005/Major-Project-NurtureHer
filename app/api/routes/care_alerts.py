"""Live care-team alert routes (E4): polled by the doctor, caregiver and mother apps.

The pop-up only ever carries the alert type, time and the mother's name; never chat text.
"""

from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_roles
from app.core.database import get_db
from app.core.security import UserRole
from app.models.user import User
from app.services import care_alerts

router = APIRouter(prefix="/care-alerts", tags=["Care-team alerts"])
participant = Depends(require_roles(UserRole.MOTHER, UserRole.DOCTOR, UserRole.CAREGIVER))


class CareAlertRead(BaseModel):
    id: UUID
    alert_type: str
    created_at: datetime
    last_triggered_at: datetime
    trigger_count: int
    mother_id: UUID
    mother_name: str
    recipient_role: str
    delivered_at: datetime | None
    acknowledged_at: datetime | None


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
    views = await care_alerts.list_for_user(db, user, limit)
    alerts = [CareAlertRead.model_validate(v, from_attributes=True) for v in views]
    return CareAlertList(
        alerts=alerts,
        unread_count=sum(1 for a in alerts if a.acknowledged_at is None),
        sound_enabled=await care_alerts.get_sound_enabled(db, user),
    )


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
