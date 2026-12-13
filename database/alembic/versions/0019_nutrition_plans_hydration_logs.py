"""add nutrition_plans and hydration_logs (previously only built by create_all)

Additive only. Databases bootstrapped by Base.metadata.create_all may already have these
tables, so each is created only when missing.

Revision ID: 0019_nutrition_hydration
Revises: 0018_care_alerts
Create Date: 2026-12-13
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0019_nutrition_hydration"
down_revision: str | None = "0018_care_alerts"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def _timestamps() -> list[sa.Column]:
    return [
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    ]


def upgrade() -> None:
    existing = set(sa.inspect(op.get_bind()).get_table_names())

    if "nutrition_plans" not in existing:
        op.create_table(
            "nutrition_plans",
            sa.Column("id", UUID, primary_key=True),
            sa.Column("category", sa.String(64), nullable=False),
            sa.Column("title", sa.String(255), nullable=False),
            sa.Column("phase", sa.String(64), nullable=True),
            sa.Column("meal_type", sa.String(32), nullable=False),
            sa.Column("description", sa.Text(), nullable=False),
            sa.Column("local_foods", sa.String(255), nullable=False),
            sa.Column("key_nutrients", sa.String(255), nullable=False),
            sa.Column("is_affordable_local", sa.Boolean(), nullable=False, server_default=sa.true()),
            *_timestamps(),
        )
        op.create_index("ix_nutrition_plans_category", "nutrition_plans", ["category"])

    if "hydration_logs" not in existing:
        op.create_table(
            "hydration_logs",
            sa.Column("id", UUID, primary_key=True),
            sa.Column("user_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("log_date", sa.Date(), nullable=False),
            sa.Column("cups", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("target_cups", sa.Integer(), nullable=False, server_default="8"),
            *_timestamps(),
        )
        op.create_index("ix_hydration_logs_user_id", "hydration_logs", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_hydration_logs_user_id", table_name="hydration_logs")
    op.drop_table("hydration_logs")
    op.drop_index("ix_nutrition_plans_category", table_name="nutrition_plans")
    op.drop_table("nutrition_plans")
