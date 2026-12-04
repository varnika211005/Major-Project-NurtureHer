"""add educational_resource_translations (stored machine translations of library articles)

Revision ID: 0016_article_translations
Revises: 0015_pcos_top_factors
Create Date: 2026-12-04
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0016_article_translations"
down_revision: str | None = "0015_pcos_top_factors"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "educational_resource_translations",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "resource_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("educational_resources.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("language", sa.String(10), nullable=False),
        sa.Column("title", sa.String(500), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("article_content", sa.Text(), nullable=False),
        sa.Column("source_hash", sa.String(64), nullable=False),
        sa.Column("translated_by", sa.String(50), nullable=False, server_default="gemini"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("resource_id", "language", name="uq_resource_translation_language"),
    )
    op.create_index("ix_educational_resource_translations_resource_id", "educational_resource_translations", ["resource_id"])


def downgrade() -> None:
    op.drop_index("ix_educational_resource_translations_resource_id", table_name="educational_resource_translations")
    op.drop_table("educational_resource_translations")
