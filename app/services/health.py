import json
import logging
from uuid import UUID

from fastapi import status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.core.security import UserRole
from app.ml.prediction_service import PCOSPredictionService
from app.models.caregiver import CaregiverContent
from app.models.user import User
from app.repositories.health import CaregiverContentRepository, PCOSRepository, PPDRepository
from app.schemas.health import CaregiverContentCreate, CaregiverContentUpdate, ChatRequest, PCOSPredictRequest, PPDAssessmentRead, PPDAssessmentRequest
from app.services.ai_chat_engine import AIChatEngine
from app.services.care_alerts import epds_alert_type, raise_alert_safely
from app.services.ppd_service import PPDRiskDetectionService
from app.services.risk import RiskService

logger = logging.getLogger(__name__)

class PCOSService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.prediction_service = PCOSPredictionService()

    async def predict(self, user: User, payload: PCOSPredictRequest):
        risk, probability, recommendations = self.prediction_service.predict(payload)
        try:
            factors = self.prediction_service.explain(payload)
        except Exception as exc:  # explanation is optional; never block a screening
            logger.warning("PCOS explanation failed: %s", type(exc).__name__)
            factors = None
        prediction = await PCOSRepository(self.db).create(
            user_id=user.id,
            risk_level=risk,
            probability=probability,
            recommendations=recommendations,
            top_factors=json.dumps(factors) if factors else None,
        )
        await RiskService(self.db).handle_high_risk(user, "pcos", risk, recommendations)
        await self.db.commit()
        return prediction

    async def history(self, user: User, limit: int = 50, offset: int = 0):
        return await PCOSRepository(self.db).for_user(user.id, limit, offset)


class PPDService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.detector = PPDRiskDetectionService()

    async def assess(self, user: User, payload: PPDAssessmentRequest):
        score, sentiment, risk = self.detector.assess(payload)
        assessment = await PPDRepository(self.db).create(
            user_id=user.id,
            epds_score=score,
            sentiment=sentiment,
            risk_level=risk,
        )
        await RiskService(self.db).handle_high_risk(user, "ppd", risk, f"EPDS score {score}; sentiment {sentiment}")
        await self.db.commit()
        alert_type = epds_alert_type(payload.answers, risk)
        if alert_type is not None and user.role == UserRole.MOTHER:
            # Snapshot first: a failed alert rolls the session back, which would expire the ORM row.
            result = PPDAssessmentRead.model_validate(assessment)
            await raise_alert_safely(self.db, mother=user, alert_type=alert_type, source="epds")
            return result
        return assessment

    async def history(self, user: User, limit: int = 50, offset: int = 0):
        return await PPDRepository(self.db).for_user(user.id, limit, offset)


class ChatService:
    """Mother AI Health Coach facade backed by unified AIChatEngine."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.engine = AIChatEngine(db)

    async def message(self, user: User, payload: ChatRequest, *, forced_audio_lang: str | None = None):
        return await self.engine.send_mother_message(
            user=user,
            message=payload.message,
            language=payload.language,
            session_id=payload.session_id,
            forced_audio_lang=forced_audio_lang,
        )

    async def history(self, user: User, limit: int = 50, offset: int = 0):
        return await self.engine.list_recent_messages(user=user, role="mother", limit=limit, offset=offset)

    async def list_sessions(self, user: User):
        return await self.engine.list_sessions(user=user, role="mother")

    async def get_session_messages(self, user: User, session_id: UUID):
        return await self.engine.get_session_messages(user=user, role="mother", session_id=session_id)

    async def delete_session(self, user: User, session_id: UUID) -> int:
        return await self.engine.delete_session(user=user, role="mother", session_id=session_id)

    async def clear_history(self, user: User) -> int:
        return await self.engine.clear_all_messages(user=user, role="mother")


class CaregiverService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def content(self, category: str, limit: int = 50, offset: int = 0) -> list[CaregiverContent]:
        return await CaregiverContentRepository(self.db).by_category(category, limit, offset)

    async def get_content(self, content_id: UUID) -> CaregiverContent:
        content = await CaregiverContentRepository(self.db).get(content_id)
        if not content:
            raise AppError("Caregiver content not found", status.HTTP_404_NOT_FOUND)
        return content

    async def create_content(self, payload: CaregiverContentCreate) -> CaregiverContent:
        content = await CaregiverContentRepository(self.db).create(**payload.model_dump())
        await self.db.commit()
        return content

    async def update_content(self, content_id: UUID, payload: CaregiverContentUpdate) -> CaregiverContent:
        repo = CaregiverContentRepository(self.db)
        content = await repo.get(content_id)
        if not content:
            raise AppError("Caregiver content not found", status.HTTP_404_NOT_FOUND)
        content = await repo.update(content, **payload.model_dump(exclude_unset=True))
        await self.db.commit()
        return content

    async def delete_content(self, content_id: UUID) -> None:
        repo = CaregiverContentRepository(self.db)
        content = await repo.get(content_id)
        if not content:
            raise AppError("Caregiver content not found", status.HTTP_404_NOT_FOUND)
        await repo.delete(content)
        await self.db.commit()
