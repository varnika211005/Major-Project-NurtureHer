from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_roles
from app.core.database import get_db
from app.core.security import UserRole
from app.models.user import User
from app.services.ai_chat_engine import AIChatEngine, ChatSessionSummary, UnifiedChatReply
from app.services.voice_service import VoiceService

router = APIRouter(prefix="/caregiver/chat", tags=["Caregiver AI Health Coach"])
caregiver_only = Depends(require_roles(UserRole.CAREGIVER))


class CaregiverChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    language: str = Field(default="en", min_length=2, max_length=16)
    session_id: UUID | None = None


class ClearHistoryResponse(BaseModel):
    message: str
    deleted_count: int


@router.post("/message", response_model=UnifiedChatReply)
async def send_caregiver_chat(
    payload: CaregiverChatRequest,
    user: User = caregiver_only,
    db: AsyncSession = Depends(get_db),
):
    """Caregiver chatbot for general maternal care and CareCircle-consented mother updates."""
    try:
        return await AIChatEngine(db).send_caregiver_message(
            caregiver=user,
            message=payload.message,
            language=payload.language,
            session_id=payload.session_id,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Caregiver chat processing error: {exc}",
        )


@router.post("/voice", response_model=UnifiedChatReply)
async def send_caregiver_voice_chat(
    language: str = "en",
    session_id: UUID | None = Query(default=None),
    file: UploadFile = File(...),
    user: User = caregiver_only,
    db: AsyncSession = Depends(get_db),
):
    """Voice endpoint for Caregiver Chatbot with automatic 6-language speech detection."""
    content = await file.read()
    try:
        transcript, detected_lang = await VoiceService().transcribe_with_language(
            content,
            language,
            mime_type=file.content_type or "audio/webm",
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    try:
        return await AIChatEngine(db).send_caregiver_message(
            caregiver=user,
            message=transcript,
            language=detected_lang,
            session_id=session_id,
            forced_audio_lang=detected_lang,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Caregiver voice chat processing error: {exc}",
        )


@router.get("/sessions", response_model=list[ChatSessionSummary])
async def list_caregiver_sessions(user: User = caregiver_only, db: AsyncSession = Depends(get_db)):
    return await AIChatEngine(db).list_sessions(user=user, role="caregiver")


@router.get("/sessions/{session_id}", response_model=list[UnifiedChatReply])
async def get_caregiver_session_messages(
    session_id: UUID,
    user: User = caregiver_only,
    db: AsyncSession = Depends(get_db),
):
    return await AIChatEngine(db).get_session_messages(user=user, role="caregiver", session_id=session_id)


@router.delete("/sessions/{session_id}", response_model=ClearHistoryResponse)
async def delete_caregiver_session(
    session_id: UUID,
    user: User = caregiver_only,
    db: AsyncSession = Depends(get_db),
):
    count = await AIChatEngine(db).delete_session(user=user, role="caregiver", session_id=session_id)
    return ClearHistoryResponse(message="Caregiver chat session deleted.", deleted_count=count)


@router.get("/history", response_model=list[UnifiedChatReply])
async def get_caregiver_chat_history(user: User = caregiver_only, db: AsyncSession = Depends(get_db)):
    return await AIChatEngine(db).list_recent_messages(user=user, role="caregiver")


@router.delete("/history", response_model=ClearHistoryResponse)
async def clear_caregiver_chat_history(user: User = caregiver_only, db: AsyncSession = Depends(get_db)):
    count = await AIChatEngine(db).clear_all_messages(user=user, role="caregiver")
    return ClearHistoryResponse(message="Caregiver chat history cleared successfully.", deleted_count=count)
