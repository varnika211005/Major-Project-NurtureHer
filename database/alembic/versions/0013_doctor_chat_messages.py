"""add doctor_chat_messages table for isolated doctor clinical RAG assistant

Revision ID: 0013_doctor_chat_messages
Revises: 0012_caregiver_chat_messages
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0013_doctor_chat_messages"
down_revision: str | None = "0012_caregiver_chat_messages"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "doctor_chat_messages",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("doctor_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("patient_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("response", sa.Text(), nullable=False),
        sa.Column("sources", sa.Text(), nullable=True),
        sa.Column("language", sa.String(length=16), server_default="en", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(op.f("ix_doctor_chat_messages_doctor_id"), "doctor_chat_messages", ["doctor_id"], unique=False)
    op.create_index(op.f("ix_doctor_chat_messages_patient_id"), "doctor_chat_messages", ["patient_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_doctor_chat_messages_patient_id"), table_name="doctor_chat_messages")
    op.drop_index(op.f("ix_doctor_chat_messages_doctor_id"), table_name="doctor_chat_messages")
    op.drop_table("doctor_chat_messages")
