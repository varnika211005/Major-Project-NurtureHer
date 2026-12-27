"""daily check-ins and quiet check-in trend notices for doctors (new tables only)

Revision ID: 0021_daily_checkins
Revises: 0020_notification_center
Create Date: 2026-12-27
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0021_daily_checkins"
down_revision: str | None = "0020_notification_center"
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
    # The app's startup create_all may already have built these tables on a development database.
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table("daily_checkins"):
        op.create_table(
            "daily_checkins",
            sa.Column("id", UUID, primary_key=True),
            sa.Column("mother_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("checkin_date", sa.Date(), nullable=False),
            sa.Column("topic", sa.String(32), nullable=False),
            sa.Column("score", sa.Integer(), nullable=True),
            sa.Column("note", sa.Text(), nullable=True),
            sa.Column("note_source", sa.String(16), nullable=True),
            sa.Column("language", sa.String(16), server_default="en", nullable=False),
            sa.Column("safety_kind", sa.String(32), nullable=True),
            *_timestamps(),
            sa.UniqueConstraint("mother_id", "checkin_date", name="uq_daily_checkin_mother_day"),
        )
        op.create_index("ix_daily_checkins_mother_id", "daily_checkins", ["mother_id"])
    if not inspector.has_table("checkin_trend_notices"):
        op.create_table(
            "checkin_trend_notices",
            sa.Column("id", UUID, primary_key=True),
            sa.Column("mother_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("doctor_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("reason", sa.String(32), nullable=False),
            sa.Column("opened_at", sa.DateTime(timezone=True), nullable=True),
            *_timestamps(),
        )
        op.create_index("ix_checkin_trend_notices_mother_id", "checkin_trend_notices", ["mother_id"])
        op.create_index("ix_checkin_trend_notices_doctor_id", "checkin_trend_notices", ["doctor_id"])


def downgrade() -> None:
    op.drop_table("checkin_trend_notices")
    op.drop_table("daily_checkins")
