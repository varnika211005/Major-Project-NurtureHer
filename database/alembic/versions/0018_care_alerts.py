"""add live care-team alert tables (care_alerts, care_alert_recipients, care_alert_preferences)

Revision ID: 0018_care_alerts
Revises: 0017_direct_messaging
Create Date: 2026-12-04
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0018_care_alerts"
down_revision: str | None = "0017_direct_messaging"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def _base_columns() -> list[sa.Column]:
    return [
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    ]


def upgrade() -> None:
    op.create_table(
        "care_alerts",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("mother_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("alert_type", sa.String(32), nullable=False),
        sa.Column("source", sa.String(32), nullable=False),
        sa.Column("trigger_count", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("last_triggered_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        *_base_columns(),
    )
    op.create_index("ix_care_alerts_mother_id", "care_alerts", ["mother_id"])

    op.create_table(
        "care_alert_recipients",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("alert_id", UUID, sa.ForeignKey("care_alerts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("recipient_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("recipient_role", sa.String(32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("acknowledged_at", sa.DateTime(timezone=True), nullable=True),
        *_base_columns(),
        sa.UniqueConstraint("alert_id", "recipient_id", name="uq_care_alert_recipient"),
    )
    op.create_index("ix_care_alert_recipients_alert_id", "care_alert_recipients", ["alert_id"])
    op.create_index("ix_care_alert_recipients_recipient_id", "care_alert_recipients", ["recipient_id"])

    op.create_table(
        "care_alert_preferences",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("user_id", UUID, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("sound_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        *_base_columns(),
    )
    op.create_index("ix_care_alert_preferences_user_id", "care_alert_preferences", ["user_id"], unique=True)


def downgrade() -> None:
    op.drop_table("care_alert_preferences")
    op.drop_table("care_alert_recipients")
    op.drop_table("care_alerts")
