"""add pcos_predictions.top_factors (per-screening SHAP contributions)

Revision ID: 0015_pcos_top_factors
Revises: 0014_chat_sessions
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0015_pcos_top_factors"
down_revision: str | None = "0014_chat_sessions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("pcos_predictions", sa.Column("top_factors", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("pcos_predictions", "top_factors")
