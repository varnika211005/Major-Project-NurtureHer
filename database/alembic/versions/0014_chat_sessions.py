"""add chat_sessions and session_id/sources columns for multi-session chatbot rebuild

Revision ID: 0014_chat_sessions
Revises: 0013_doctor_chat_messages
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0014_chat_sessions"
down_revision: str | None = "0013_doctor_chat_messages"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "chat_sessions",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column("title", sa.String(length=160), server_default="New Chat", nullable=False),
        sa.Column("patient_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(op.f("ix_chat_sessions_user_id"), "chat_sessions", ["user_id"], unique=False)
    op.create_index(op.f("ix_chat_sessions_role"), "chat_sessions", ["role"], unique=False)

    op.add_column("chat_messages", sa.Column("session_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("chat_sessions.id", ondelete="CASCADE"), nullable=True))
    op.add_column("chat_messages", sa.Column("sources", sa.Text(), nullable=True))
    op.create_index(op.f("ix_chat_messages_session_id"), "chat_messages", ["session_id"], unique=False)

    op.add_column("caregiver_chat_messages", sa.Column("session_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("chat_sessions.id", ondelete="CASCADE"), nullable=True))
    op.create_index(op.f("ix_caregiver_chat_messages_session_id"), "caregiver_chat_messages", ["session_id"], unique=False)

    op.add_column("doctor_chat_messages", sa.Column("session_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("chat_sessions.id", ondelete="CASCADE"), nullable=True))
    op.create_index(op.f("ix_doctor_chat_messages_session_id"), "doctor_chat_messages", ["session_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_doctor_chat_messages_session_id"), table_name="doctor_chat_messages")
    op.drop_column("doctor_chat_messages", "session_id")
    op.drop_index(op.f("ix_caregiver_chat_messages_session_id"), table_name="caregiver_chat_messages")
    op.drop_column("caregiver_chat_messages", "session_id")
    op.drop_index(op.f("ix_chat_messages_session_id"), table_name="chat_messages")
    op.drop_column("chat_messages", "sources")
    op.drop_column("chat_messages", "session_id")
    op.drop_index(op.f("ix_chat_sessions_role"), table_name="chat_sessions")
    op.drop_index(op.f("ix_chat_sessions_user_id"), table_name="chat_sessions")
    op.drop_table("chat_sessions")
