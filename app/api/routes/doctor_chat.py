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

router = APIRouter(prefix="/doctor/chat", tags=["Doctor Clinical AI Assistant"])
doctor_or_admin = Depends(require_roles(UserRole.DOCTOR, UserRole.ADMIN))


class DoctorChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=3000)
    language: str = Field(default="en", min_length=2, max_length=16)
    patient_id: UUID | None = None
    session_id: UUID | None = None


class DoctorClearHistoryResponse(BaseModel):
    message: str
    deleted_count: int


@router.post("/message", response_model=UnifiedChatReply)
async def send_doctor_chat(
    payload: DoctorChatRequest,
    user: User = doctor_or_admin,
    db: AsyncSession = Depends(get_db),
):
    """Doctor-only Clinical OB/GYN & Patient-Scoped AI Assistant."""
    try:
        return await AIChatEngine(db).send_doctor_message(
            doctor=user,
            message=payload.message,
            language=payload.language,
            patient_id=payload.patient_id,
            session_id=payload.session_id,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Doctor clinical assistant error: {exc}",
        )


@router.post("/voice", response_model=UnifiedChatReply)
async def send_doctor_voice_chat(
    language: str = "en",
    patient_id: UUID | None = Query(default=None),
    session_id: UUID | None = Query(default=None),
    file: UploadFile = File(...),
    user: User = doctor_or_admin,
    db: AsyncSession = Depends(get_db),
):
    """Voice endpoint for Doctor Clinical Assistant with automatic 6-language audio detection."""
    content = await file.read()
    try:
        transcript, detected_lang = await VoiceService().transcribe_with_language(
            content,
            language,
            mime_type=file.content_type or "audio/webm",
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    return await AIChatEngine(db).send_doctor_message(
        doctor=user,
        message=transcript,
        language=detected_lang,
        patient_id=patient_id,
        session_id=session_id,
        forced_audio_lang=detected_lang,
    )


@router.get("/sessions", response_model=list[ChatSessionSummary])
async def list_doctor_sessions(user: User = doctor_or_admin, db: AsyncSession = Depends(get_db)):
    return await AIChatEngine(db).list_sessions(user=user, role="doctor")


@router.get("/sessions/{session_id}", response_model=list[UnifiedChatReply])
async def get_doctor_session_messages(
    session_id: UUID,
    user: User = doctor_or_admin,
    db: AsyncSession = Depends(get_db),
):
    return await AIChatEngine(db).get_session_messages(user=user, role="doctor", session_id=session_id)


@router.delete("/sessions/{session_id}", response_model=DoctorClearHistoryResponse)
async def delete_doctor_session(
    session_id: UUID,
    user: User = doctor_or_admin,
    db: AsyncSession = Depends(get_db),
):
    count = await AIChatEngine(db).delete_session(user=user, role="doctor", session_id=session_id)
    return DoctorClearHistoryResponse(message="Doctor clinical chat session deleted.", deleted_count=count)


@router.get("/history", response_model=list[UnifiedChatReply])
async def get_doctor_chat_history(user: User = doctor_or_admin, db: AsyncSession = Depends(get_db)):
    return await AIChatEngine(db).list_recent_messages(user=user, role="doctor")


@router.delete("/history", response_model=DoctorClearHistoryResponse)
async def clear_doctor_chat_history(user: User = doctor_or_admin, db: AsyncSession = Depends(get_db)):
    count = await AIChatEngine(db).clear_all_messages(user=user, role="doctor")
    return DoctorClearHistoryResponse(
        message="Doctor clinical chat history cleared successfully.",
        deleted_count=count,
    )
