"""Projects a station may work on.

No rows for a station means every project, so existing stations keep seeing
everything. ``project_id`` has no cascade on purpose: deleting a project a
station is limited to is refused by the API rather than silently widening
that station to all projects. Guarded so a database created by
``SQLModel.metadata.create_all`` upgrades cleanly.

Revision ID: b7d3e5a9c214
Revises: a6c2e8f41d73
"""
from alembic import op
import sqlalchemy as sa

revision = "b7d3e5a9c214"
down_revision = "a6c2e8f41d73"
branch_labels = None
depends_on = None

TABLE = "stationproject"


def _exists() -> bool:
    return TABLE in sa.inspect(op.get_bind()).get_table_names()


def upgrade():
    if _exists():
        return
    op.create_table(
        TABLE,
        sa.Column("station_id", sa.Integer(), sa.ForeignKey("station.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("project_id", sa.Integer(), sa.ForeignKey("project.id"), primary_key=True),
    )
    op.create_index("ix_stationproject_project_id", TABLE, ["project_id"])


def downgrade():
    if _exists():
        op.drop_table(TABLE)
