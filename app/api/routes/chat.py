from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import PaginationParams, get_current_user, pagination_params
from app.core.database import get_db
from app.models.user import User
from app.schemas.health import ChatRead, ChatRequest
from app.services.ai_chat_engine import ChatSessionSummary
from app.services.health import ChatService
from app.services.voice_service import MAX_VOICE_BYTES, VoiceService

router = APIRouter(prefix="/chat", tags=["AI Health Coach"])


class TTSRequest(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    language: str = Field(default="en", min_length=2, max_length=16)


class TTSResponse(BaseModel):
    audio_base64: str
    encoding: str = "base64"
    media_type: str = "audio/plain"


class TranscriptionRead(BaseModel):
    text: str
    language: str


class ClearChatResponse(BaseModel):
    message: str
    deleted_count: int


@router.post("/message", response_model=ChatRead)
async def message(payload: ChatRequest, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await ChatService(db).message(user, payload)


@router.post("/transcribe", response_model=TranscriptionRead)
async def transcribe(
    language: str = Query(default="en", min_length=2, max_length=16),
    file: UploadFile = File(...),
    _: User = Depends(get_current_user),
):
    """The words in a recording, for the message box. Nothing is stored or sent to the assistant."""
    content = await file.read(MAX_VOICE_BYTES + 1)
    if len(content) > MAX_VOICE_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Voice note is too long")
    try:
        text, spoken = await VoiceService().transcribe_with_language(content, language, mime_type=file.content_type or "audio/webm")
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    return TranscriptionRead(text=text, language=spoken)


@router.post("/voice", response_model=ChatRead)
async def voice(
    language: str = "en",
    session_id: UUID | None = Query(default=None),
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    content = await file.read()
    try:
        transcript, detected_lang = await VoiceService().transcribe_with_language(
            content,
            language,
            mime_type=file.content_type or "audio/webm",
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    return await ChatService(db).message(
        user,
        ChatRequest(message=transcript, language=detected_lang, session_id=session_id),
        forced_audio_lang=detected_lang,
    )


@router.post("/tts", response_model=TTSResponse)
async def text_to_speech(payload: TTSRequest, _: User = Depends(get_current_user)):
    audio = await VoiceService().synthesize(payload.text, payload.language)
    return TTSResponse(audio_base64=audio)


@router.get("/sessions", response_model=list[ChatSessionSummary])
async def list_sessions(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await ChatService(db).list_sessions(user)


@router.get("/sessions/{session_id}", response_model=list[ChatRead])
async def get_session_messages(
    session_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ChatService(db).get_session_messages(user, session_id)


@router.delete("/sessions/{session_id}", response_model=ClearChatResponse)
async def delete_session(
    session_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    count = await ChatService(db).delete_session(user, session_id)
    return ClearChatResponse(message="Chat session deleted.", deleted_count=count)


@router.get("/history", response_model=list[ChatRead])
async def history(
    pagination: PaginationParams = Depends(pagination_params),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await ChatService(db).history(user, pagination.limit, pagination.offset)


@router.delete("/history", response_model=ClearChatResponse)
async def clear_history(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    count = await ChatService(db).clear_history(user)
    return ClearChatResponse(message="Mother chat history cleared.", deleted_count=count)
