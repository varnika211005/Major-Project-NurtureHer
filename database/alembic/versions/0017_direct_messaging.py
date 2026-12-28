"""add direct messaging tables (care-team group + private mother-doctor / mother-caregiver chats)

Revision ID: 0017_direct_messaging
Revises: 0016_article_translations
Create Date: 2026-12-04
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0017_direct_messaging"
down_revision: str | None = "0016_article_translations"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def _base_columns() -> list[sa.Column]:
    return [
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    ]


def upgrade() -> None:
    # 0016 created educational_resource_translations without the updated_at/deleted_at columns that
    # every model inherits from Base; add them (additive only) so inserts work on Postgres.
    existing = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("educational_resource_translations")}
    with op.batch_alter_table("educational_resource_translations") as batch:
        if "updated_at" not in existing:
            batch.add_column(sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))
        if "deleted_at" not in existing:
            batch.add_column(sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "dm_conversations",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("mother_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("pair_key", sa.String(80), nullable=False),
        sa.Column("doctor_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("caregiver_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        *_base_columns(),
        sa.UniqueConstraint("mother_id", "pair_key", name="uq_dm_conversation_mother_pair"),
    )
    op.create_index("ix_dm_conversations_mother_id", "dm_conversations", ["mother_id"])
    op.create_index("ix_dm_conversations_doctor_id", "dm_conversations", ["doctor_id"])
    op.create_index("ix_dm_conversations_caregiver_id", "dm_conversations", ["caregiver_id"])

    op.create_table(
        "dm_participants",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("conversation_id", UUID, sa.ForeignKey("dm_conversations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("last_read_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("joined_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("left_at", sa.DateTime(timezone=True), nullable=True),
        *_base_columns(),
        sa.UniqueConstraint("conversation_id", "user_id", name="uq_dm_participant"),
    )
    op.create_index("ix_dm_participants_conversation_id", "dm_participants", ["conversation_id"])
    op.create_index("ix_dm_participants_user_id", "dm_participants", ["user_id"])

    op.create_table(
        "dm_messages",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("conversation_id", UUID, sa.ForeignKey("dm_conversations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("sender_id", UUID, sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        *_base_columns(),
    )
    op.create_index("ix_dm_messages_conversation_id", "dm_messages", ["conversation_id"])
    op.create_index("ix_dm_messages_sender_id", "dm_messages", ["sender_id"])
    op.create_index("ix_dm_messages_created_at", "dm_messages", ["created_at"])


def downgrade() -> None:
    op.drop_table("dm_messages")
    op.drop_table("dm_participants")
    op.drop_table("dm_conversations")
    # The columns added to educational_resource_translations are left in place (additive-only policy).
