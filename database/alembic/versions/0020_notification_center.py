"""notification center: one row per emergency event, opened_at per recipient, unassigned alerts

Revision ID: 0020_notification_center
Revises: 0019_nutrition_hydration
Create Date: 2026-12-27
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0020_notification_center"
down_revision: str | None = "0019_nutrition_hydration"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UUID = postgresql.UUID(as_uuid=True)


def upgrade() -> None:
    op.add_column("care_alerts", sa.Column("unassigned", sa.Boolean(), server_default=sa.false(), nullable=False))
    op.add_column("care_alert_recipients", sa.Column("opened_at", sa.DateTime(timezone=True), nullable=True))
    # The app's startup create_all may already have built the new table on a development database.
    if sa.inspect(op.get_bind()).has_table("care_alert_events"):
        return
    op.create_table(
        "care_alert_events",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("alert_id", UUID, sa.ForeignKey("care_alerts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("source", sa.String(32), nullable=False),
        sa.Column("chat_message_id", UUID, sa.ForeignKey("chat_messages.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_care_alert_events_alert_id", "care_alert_events", ["alert_id"])


def downgrade() -> None:
    op.drop_table("care_alert_events")
    op.drop_column("care_alert_recipients", "opened_at")
    op.drop_column("care_alerts", "unassigned")
