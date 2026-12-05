"""SQLModel tables.

Hierarchy::

    Printer ←── Template ←── Discipline ←── DataHall ←── Project
                                ↑
                              Label

A Template is a reusable ZPL/raster config that targets one Printer. A
Discipline is bound to one Template — that's how we know *how* to print a
given label. Labels are owned by a Discipline.
"""
from __future__ import annotations

from datetime import datetime, timezone, timedelta
from enum import Enum
from typing import Optional

from sqlmodel import Field, Relationship, SQLModel, UniqueConstraint
from sqlalchemy import Column, JSON, CheckConstraint, Index


def _utcnow() -> datetime:
    """Timezone-aware UTC ``now`` — replaces deprecated ``datetime.utcnow``."""
    return datetime.now(timezone.utc)


class HAlign(str, Enum):
    LEFT = "LEFT"
    CENTER = "CENTER"
    RIGHT = "RIGHT"


class VAlign(str, Enum):
    TOP = "TOP"
    CENTER = "CENTER"
    BOTTOM = "BOTTOM"


# ──────────────────────────── printer / template ────────────────────────────

class Printer(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(unique=True)
    ip: str
    port: int = 9100
    notes: str = ""
    # "epl2" = historical Android EZPL framing (persisted legacy key).
    # "ezpl" = explicit Panduit TDP43ME framing with checked geometry.
    # "jscript" = cab-OEM DP4300H/DP4600H. Determines which build_*_job runs.
    protocol: str = "epl2"
    # Printhead resolution in DPI. DP4300H = 300, DP4600H = 600. cab places a
    # downloaded bitmap one dot per printer dot (no DPI scaling of its own), so
    # the JScript raster is rendered at this density — a 600-DPI head then
    # prints at the same physical label size as a 300-DPI one.
    dpi: int = 300
    model: str = "custom"
    snmp_enabled: bool = True
    snmp_port: int = 161
    snmp_community: Optional[str] = Field(default=None, repr=False)
    qr_media_id: str = "DK-2246"
    qr_label_length_mm: int = 60
    # Physical print-axis corrections keyed by exact catalog material SKU.
    material_calibrations: dict = Field(default_factory=dict, sa_column=Column(JSON, nullable=False, default=dict))


class Station(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    username: str = Field(unique=True, index=True)
    display_name: str
    password_hash: str
    enabled: bool = True
    session_version: str
    default_printer_id: int | None = Field(default=None, foreign_key="printer.id")


class StationPrinter(SQLModel, table=True):
    station_id: int = Field(foreign_key="station.id", primary_key=True, ondelete="CASCADE")
    printer_id: int = Field(foreign_key="printer.id", primary_key=True, index=True)


class StationProject(SQLModel, table=True):
    """Projects a station may work on. No rows: every project."""
    station_id: int = Field(foreign_key="station.id", primary_key=True, ondelete="CASCADE")
    project_id: int = Field(foreign_key="project.id", primary_key=True, index=True)


class Template(SQLModel, table=True):
    """Reusable print config — references a printer; configures bitmap rendering.

    Field names match the Android app's ``PrintSettings`` (and the on-disk
    ``PANDUIT_TEMPLATE_EXPORT_V1`` order in ``default_templates.txt``):
    each ``*_top``/``*_bottom``/``*_left``/``*_right`` is one **edge** of
    that text rectangle (not x/y/width/height).
    """
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(unique=True)
    printer_id: int = Field(foreign_key="printer.id")
    printer_ids: list[int] = Field(default_factory=list, sa_column=Column(JSON, nullable=False, default=list))

    # Bitmap geometry
    bytes_per_row: int
    height: int

    # Left text rectangle (edges, px)
    left_top: float = 0
    left_bottom: float = 0
    left_left: float = 0
    left_right: float = 0

    # Right text rectangle (edges, px)
    right_top: float = 0
    right_bottom: float = 0
    right_left: float = 0
    right_right: float = 0

    # Inter-rect padding (px)
    gap_top: float = 0
    gap_bottom: float = 0
    gap_left: float = 0
    gap_right: float = 0

    # Default text — shown when no override comes from the cable row
    left_text: str = "TEXT+12345"
    right_text: str = "TEXT+12345"

    # Typography
    auto_fit: bool = False
    min_font_pt: float = 4
    letter_spacing_px: float = 0
    line_spacing_px: float | None = None
    left_pt: float = 7
    right_pt: float = 7
    h_align: HAlign = HAlign.CENTER
    v_align: VAlign = VAlign.CENTER
    font_name: str = "Microsoft Sans Serif"
    font_style: str = "Bold"

    # Per-side baseline offsets (px), useful for fine vertical alignment
    left_offset: float = 0
    right_offset: float = 0

    # Horizontal glyph stretch (1.0 = none; ~1.12 matches EasyMark on Turn-Tell)
    scale_x: float = 1.0

    # Print each text block twice within its rectangle — bottom copy upright,
    # top copy rotated 180° (same text) — so a self-laminating wrap reads from
    # either side. Off = the normal single print.
    mirror_legend: bool = False
    # JScript material feed; zero height preserves automatic legacy geometry.
    material_sku: str = ""
    media_height_mm: float = 0
    media_gap_mm: float = 3


# ──────────────────────────── project hierarchy ────────────────────────────

class Project(SQLModel, table=True):
    require_rfid: bool = False
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(unique=True)


class DataHall(SQLModel, table=True):
    __table_args__ = (UniqueConstraint("project_id", "name"),)
    id: Optional[int] = Field(default=None, primary_key=True)
    project_id: int = Field(foreign_key="project.id", index=True)
    name: str


class Discipline(SQLModel, table=True):
    """One discipline (subfolder with .xlsx in the original CLI layout)."""
    __table_args__ = (UniqueConstraint("data_hall_id", "name"),)
    id: Optional[int] = Field(default=None, primary_key=True)
    data_hall_id: int = Field(foreign_key="datahall.id", index=True)
    name: str
    template_id: Optional[int] = Field(default=None, foreign_key="template.id")
    color: str = "FFFFFF"
    # When on, imports into this discipline parse "BUNDLE #N" / "BDL #N" header
    # rows: the header itself is skipped (not a label) and every label below it
    # is tagged with that bundle number (Label.bundle), enabling print-by-bundle.
    bundle_mode: bool = False
    # Leg disciplines point at the discipline holding their trunk labels; a
    # leg and its trunk share Label.trunk_no.
    trunk_discipline_id: Optional[int] = Field(default=None, foreign_key="discipline.id")


class Import(SQLModel, table=True):
    """One XLSX upload. Owns a batch of ``Label`` rows.

    Lets the UI list uploaded files per discipline and delete them as a
    unit (which cascades the labels via ``Label.import_id``).
    """
    id: Optional[int] = Field(default=None, primary_key=True)
    discipline_id: int = Field(foreign_key="discipline.id", index=True)
    filename: str
    uploaded_at: datetime = Field(default_factory=_utcnow, index=True)
    sheets: int = 0
    rows: int = 0
    skipped: int = 0


class Label(SQLModel, table=True):
    """One label row from an imported workbook."""
    # Every "with trunk" print looks up one discipline's trunk by number.
    __table_args__ = (Index("ix_label_discipline_trunk", "discipline_id", "trunk_no"),)
    id: Optional[int] = Field(default=None, primary_key=True)
    discipline_id: int = Field(foreign_key="discipline.id", index=True)
    import_id: Optional[int] = Field(
        default=None, foreign_key="import.id", index=True
    )
    sheet_name: str = ""
    source_file: str = ""
    row_idx: int = 0
    left_text: str = ""
    right_text: str = ""
    # Bundle this label belongs to (from a "BUNDLE #N" header during import when
    # the discipline has bundle_mode on). None for normal / non-bundle imports.
    bundle: Optional[str] = Field(default=None, index=True)
    # From the workbook's `Trunk#` / `Leg #` columns. Leg label text may carry
    # no cable number at all, so these are the only link between a leg and
    # its trunk. None for workbooks without those columns.
    trunk_no: Optional[str] = Field(default=None)
    leg_no: Optional[str] = Field(default=None)


# ──────────────────────────── shared lists / logs ────────────────────────────

class Reason(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    text: str = Field(unique=True)
    sort_order: int = 0


class AuthName(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(unique=True)


# A claim with no progress for this long is an interrupted job, not an active
# one. Both the cart's own expiry sweep and the admin unblock path read it, so
# the two can never disagree about which items are still printing.
CLAIM_EXPIRY = timedelta(minutes=5)


class CartItem(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    session_id: str = Field(index=True)
    label_id: Optional[int] = Field(default=None, foreign_key="label.id")
    added_at: datetime = Field(default_factory=_utcnow)
    left_text: str = ""
    right_text: str = ""
    # A durable claim prevents two workers from sending the same queued item.
    # Interrupted/partial sends become uncertain and require operator review.
    status: str = Field(default="queued", index=True)
    error: str = ""
    claim_token: str = Field(default="", index=True)
    claimed_at: Optional[datetime] = None


class PrintLog(SQLModel, table=True):
    # A station's own recent prints, newest first (GET /api/cart/recent).
    __table_args__ = (Index("ix_printlog_station_ts", "station_id", "ts"),)
    station_id: Optional[int] = None
    station_name: str = ""
    printer_name: str = ""
    project_id: Optional[int] = None
    project_name: str = ""
    operator_source: str = "manual"
    operator_verified: bool = False
    operator_employee_id: Optional[str] = None
    id: Optional[int] = Field(default=None, primary_key=True)
    ts: datetime = Field(default_factory=_utcnow, index=True)
    label_kind: str = 'cable'
    qr_scan: str = ''
    media_code: str = ''
    printer_model: str = ''
    source_reference: str = ''
    integration_id: str = ''
    external_project_id: str = ''
    print_purpose: str = ''
    template_name: str = ""
    printer_ip: str = ""
    operator: str = ""
    reason: str = ""
    left_text: str = ""
    right_text: str = ""
    status: str = "ok"
    error: str = ""
    # The catalogue label printed and its discipline, written by the cart and
    # the direct print route. Null on rows written before these columns and on
    # prints of a template's own text. No foreign keys, like project_id and
    # station_id: history outlives re-imports and deletes, so the label may be
    # gone or its id reused. Compare the printed text before trusting it.
    label_id: Optional[int] = Field(default=None, index=True)
    discipline_id: Optional[int] = None


class ApiKey(SQLModel, table=True):
    """A credential for machine-to-machine print access.

    External apps authenticate with the ``X-API-Key`` header instead of the
    admin JWT. We never store the raw key — only its SHA-256 hash. ``prefix``
    is the leading, non-secret slice we keep so the admin UI can show *which*
    key is which, and so lookup can narrow before the constant-time compare.
    The plaintext is returned exactly once, at creation.
    """
    __tablename__ = "apikey"
    id: Optional[int] = Field(default=None, primary_key=True)
    name: str = Field(unique=True)          # human label of the consuming app
    prefix: str = Field(index=True)         # first chars of the key, for display
    key_hash: str                            # sha256 hex of the full key
    enabled: bool = True
    created_at: datetime = Field(default_factory=_utcnow, index=True)
    last_used_at: Optional[datetime] = None
    integration_id: Optional[str] = Field(default=None, foreign_key="integration.id", index=True)
    scopes: list[str] = Field(default_factory=lambda: ["legacy_catalog", "legacy_print"], sa_column=Column(JSON, nullable=False))


class IntegrationPrintRequest(SQLModel, table=True):
    """Permanent send reservation; never expire automatically or cascade-delete.

    Credential hash scopes requests without retaining plaintext credentials or
    depending on API-key row IDs (SQLite may reuse those after deletion).
    """
    credential_hash: str = Field(primary_key=True)
    idempotency_key: str = Field(primary_key=True, max_length=200)
    request_hash: str
    created_at: datetime = Field(default_factory=_utcnow)
    # reserved includes interrupted/uncertain attempts; it is never reclaimed.
    state: str = "reserved"
    status_code: Optional[int] = None
    response_body: Optional[dict] = Field(default=None, sa_column=Column(JSON))
    response_headers: Optional[dict] = Field(default=None, sa_column=Column(JSON))
    # Live progress of a multi-label send, read by the caller while the request runs: labels
    # due and labels already handed to the printer (sent or failed). Informational only.
    progress_total: Optional[int] = None
    progress_sent: Optional[int] = None


class Integration(SQLModel, table=True):
    """Stable credential namespace; rotations never change this identity."""
    id: str = Field(primary_key=True)
    name: str = Field(unique=True)
    created_at: datetime = Field(default_factory=_utcnow)


class ProjectPrintPolicy(SQLModel, table=True):
    __table_args__ = (UniqueConstraint('integration_id', 'external_project_id'), CheckConstraint('revision > 0', name='ck_policy_revision'))
    id: str = Field(primary_key=True)
    integration_id: str = Field(foreign_key='integration.id', index=True)
    external_project_id: str
    # Display only: the caller's own project name, sent with each policy save.
    # Never used for routing or authorization.
    external_project_name: Optional[str] = Field(default=None, max_length=200)
    revision: int = 1
    tds_project_id: Optional[int] = Field(default=None, foreign_key='project.id')
    cable_default_printer_id: Optional[int] = Field(default=None, foreign_key='printer.id')
    qr_default_printer_id: Optional[int] = Field(default=None, foreign_key='printer.id')


class ProjectPrinterAssignment(SQLModel, table=True):
    __table_args__ = (UniqueConstraint('policy_id', 'purpose', 'printer_id'), CheckConstraint("purpose IN ('cable_labels','qr_labels')", name='ck_assignment_purpose'))
    id: Optional[int] = Field(default=None, primary_key=True)
    policy_id: str = Field(foreign_key='projectprintpolicy.id', index=True)
    purpose: str
    printer_id: int = Field(foreign_key='printer.id', index=True)


class PolicyAudit(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    integration_id: str = Field(foreign_key='integration.id')
    external_project_id: str
    actor: str = ''
    ts: datetime = Field(default_factory=_utcnow)
    before: dict = Field(sa_column=Column(JSON, nullable=False))
    after: dict = Field(sa_column=Column(JSON, nullable=False))
