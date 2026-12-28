"""Direct messaging routes (E3): care-team group chat and private mother-doctor / mother-caregiver chats.

Messages are plain person-to-person text; they are not passed through the AI.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_roles
from app.core.database import get_db
from app.core.security import UserRole
from app.models.user import User
from app.services import messaging

router = APIRouter(prefix="/messages", tags=["Direct messages"])
participant = Depends(require_roles(UserRole.MOTHER, UserRole.DOCTOR, UserRole.CAREGIVER))


class SendMessagePayload(BaseModel):
    body: str = Field(min_length=1, max_length=messaging.MAX_MESSAGE_LENGTH)

    @field_validator("body")
    @classmethod
    def not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Message cannot be empty")
        return value


async def _conversation_or_404(db: AsyncSession, user: User, conversation_id: UUID):
    conv = await messaging.get_accessible_conversation(db, user, conversation_id)
    if conv is None:
        await db.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")
    return conv


@router.get("/conversations")
async def list_conversations(user: User = participant, db: AsyncSession = Depends(get_db)) -> dict:
    """The caller's conversations, created automatically from live care relationships, with unread counts."""
    conversations = await messaging.list_conversations(db, user)
    return {
        "conversations": conversations,
        "total_unread": sum(c["unread_count"] for c in conversations),
    }


@router.get("/conversations/{conversation_id}/messages")
async def get_messages(conversation_id: UUID, user: User = participant, db: AsyncSession = Depends(get_db)) -> dict:
    """Latest messages in a conversation the caller belongs to; marks them read."""
    conv = await _conversation_or_404(db, user, conversation_id)
    return {"conversation_id": str(conv.id), "kind": conv.kind, "messages": await messaging.read_messages(db, user, conv)}


@router.post("/conversations/{conversation_id}/messages", status_code=status.HTTP_201_CREATED)
async def post_message(
    conversation_id: UUID,
    payload: SendMessagePayload,
    user: User = participant,
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Send a message to a conversation the caller belongs to."""
    conv = await _conversation_or_404(db, user, conversation_id)
    return await messaging.send_message(db, user, conv, payload.body)
