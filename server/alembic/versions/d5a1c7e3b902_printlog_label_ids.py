"""Label and discipline of each print, and a station's history index.

``printlog.label_id`` and ``printlog.discipline_id`` let a station read back
what it printed (GET /api/cart/recent) and add a label again by id. Both are
nullable: rows written before this revision stay as they are. No foreign keys,
like ``project_id`` and ``station_id`` on the same table, because history
outlives re-imports and deletes. ``ix_printlog_station_ts`` serves the
newest-first read of one station. Guarded like a6c2e8f41d73 so a database
created by ``SQLModel.metadata.create_all`` upgrades cleanly.

Revision ID: d5a1c7e3b902
Revises: b7d3e5a9c214
"""
from alembic import op
import sqlalchemy as sa

revision = "d5a1c7e3b902"
down_revision = "b7d3e5a9c214"
branch_labels = None
depends_on = None

TABLE = "printlog"
COLUMNS = ("label_id", "discipline_id")
INDEXES = {"ix_printlog_label_id": ["label_id"], "ix_printlog_station_ts": ["station_id", "ts"]}


def _columns() -> set[str]:
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(TABLE)}


def _indexes() -> set[str]:
    return {i["name"] for i in sa.inspect(op.get_bind()).get_indexes(TABLE)}


def upgrade():
    existing = _columns()
    for name in COLUMNS:
        if name not in existing:
            op.add_column(TABLE, sa.Column(name, sa.Integer(), nullable=True))
    present = _indexes()
    for name, columns in INDEXES.items():
        if name not in present:
            op.create_index(name, TABLE, columns)


def downgrade():
    # Indexes first: SQLite cannot drop a column an index still names.
    present = _indexes()
    for name in INDEXES:
        if name in present:
            op.drop_index(name, table_name=TABLE)
    existing = _columns()
    with op.batch_alter_table(TABLE, recreate="never") as batch:
        for name in COLUMNS:
            if name in existing:
                batch.drop_column(name)
