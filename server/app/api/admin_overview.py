"""Admin → Overview: one read that paints the landing page.

Counts of what is set up, what needs attention, how printing went and what was
imported. Three rules shape every query here:

* Database only. Whether a printer is online is the ping endpoints' business
  and is fetched separately by the page, so this answer is never held up by an
  unreachable device.
* Read only. Printing and imports share SQLite's single writer lock; nothing
  here may take it.
* Bounded. ``label`` holds millions of rows and ``printlog`` is indexed on
  ``ts`` alone: labels are counted without a filter or reached through their
  discipline indexes, and print history is read inside the last seven days or
  from the newest end of the index.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Annotated, List, Literal, Optional, Union

from fastapi import APIRouter, Depends
from pydantic import AfterValidator, BaseModel
from sqlalchemy import case, func
from sqlalchemy.orm import aliased
from sqlmodel import Session, select

from .. import rfid
from ..auth_admin import require_admin
from ..db import get_session
from ..models import (ApiKey, CartItem, DataHall, Discipline, Import, Integration, Label, Printer, PrintLog,
                      Project, ProjectPrinterAssignment, ProjectPrintPolicy, Station, StationPrinter,
                      StationProject, Template)

router = APIRouter(prefix='/api/admin', tags=['admin'], dependencies=[Depends(require_admin)])

ITEM_CAP = 20          # attention items listed per kind; ``count`` stays the true total
RECENT_PRINTS = 8
RECENT_FAILURES = 5
RECENT_IMPORTS = 5
CHART_DAYS = 7

# Print history's buckets (history.py), so the two screens never disagree:
# sent = ok, errors = error, uncertain = uncertain + sending. History folds
# refused API requests into attempts only; here they are also shown apart.
_BUCKET = {'ok': 'sent', 'error': 'errors', 'uncertain': 'uncertain', 'sending': 'uncertain', 'denied': 'denied'}
_FAILED = ('error', 'uncertain', 'sending')

Severity = Literal['warn', 'info']
Section = Literal['history', 'printers', 'projects', 'templates', 'stations', 'integrations']
AttentionKind = Literal[
    'print_failures_24h', 'cart_uncertain', 'cable_printer_without_template', 'cable_printer_without_station',
    'discipline_without_template', 'legs_missing_trunk_no', 'trunk_discipline_without_template',
    'rfid_not_configured', 'policy_unbound', 'integration_without_enabled_key', 'template_unused',
    'no_stations', 'station_disabled', 'policy_without_cable_default']

# kind → (admin section that fixes it, severity). Warnings are listed before
# notes, each group in this order: printing first, then setup order.
_KINDS: dict[AttentionKind, tuple[Section, Severity]] = {
    'print_failures_24h': ('history', 'warn'),
    'cart_uncertain': ('history', 'warn'),
    'cable_printer_without_template': ('printers', 'warn'),
    'cable_printer_without_station': ('printers', 'warn'),
    'discipline_without_template': ('projects', 'warn'),
    'legs_missing_trunk_no': ('projects', 'warn'),
    'trunk_discipline_without_template': ('projects', 'warn'),
    'rfid_not_configured': ('projects', 'warn'),
    'policy_unbound': ('integrations', 'warn'),
    'integration_without_enabled_key': ('integrations', 'warn'),
    'template_unused': ('templates', 'info'),
    'no_stations': ('stations', 'info'),
    'station_disabled': ('stations', 'info'),
    'policy_without_cable_default': ('integrations', 'info'),
}


def _now() -> datetime:
    """The one clock of a response; tests replace it."""
    return datetime.now(timezone.utc)


def _utc(value: datetime) -> datetime:
    """Timestamps are stored as UTC without an offset. Depending on the SQLModel
    version they come back naive or already UTC; either way they leave saying so."""
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


UtcDatetime = Annotated[datetime, AfterValidator(_utc)]


class ProjectCounts(BaseModel):
    total: int
    halls: int
    disciplines: int
    require_rfid: int


class LabelCounts(BaseModel):
    total: int


class TemplateCounts(BaseModel):
    total: int
    unused: int


class PrinterCounts(BaseModel):
    total: int
    cable: int
    qr: int


class StationCounts(BaseModel):
    total: int
    enabled: int
    limited: int            # stations restricted to chosen projects
    login_required: bool    # Print and Kiosk ask for a station login once one station exists


class IntegrationCounts(BaseModel):
    total: int
    policies: int
    scoped_keys: int
    scoped_keys_enabled: int
    legacy_keys: int
    legacy_keys_enabled: int


class PrintWindow(BaseModel):
    attempts: int = 0
    sent: int = 0
    errors: int = 0
    uncertain: int = 0
    denied: int = 0


class PrintDay(BaseModel):
    day: str                # YYYY-MM-DD, a UTC calendar day
    attempts: int = 0
    sent: int = 0
    failed: int = 0         # errors + uncertain; refused requests are attempts only


class PrintRow(BaseModel):
    id: int
    ts: UtcDatetime
    status: str
    error: str
    printer_name: str
    station_id: Optional[int]
    station_name: str
    project_id: Optional[int]
    project_name: str
    operator: str
    label_kind: str
    template_name: str
    left_text: str
    right_text: str


class Prints(BaseModel):
    last_24h: PrintWindow
    last_7d: PrintWindow
    by_day: List[PrintDay]
    last_at: Optional[UtcDatetime]
    recent: List[PrintRow]
    recent_failures: List[PrintRow]


class ImportRow(BaseModel):
    id: int
    filename: str
    uploaded_at: UtcDatetime
    rows: int
    skipped: int
    discipline_id: int
    discipline_name: str
    data_hall_name: str
    project_id: int
    project_name: str


class Imports(BaseModel):
    total: int
    recent: List[ImportRow]


class AttentionItem(BaseModel):
    # The entity's own id. A policy has no page of its own and carries its
    # integration's id; a per-printer group of failed prints has none.
    id: Union[int, str, None] = None
    name: str
    context: str = ''               # where it lives, or the latest error of a failure group
    count: Optional[int] = None     # a per-item number where the kind has one (labels, legs, printers, prints)


class Attention(BaseModel):
    kind: AttentionKind
    severity: Severity
    section: Section
    count: int                      # everything affected, not just the items listed
    items: List[AttentionItem]      # at most ITEM_CAP


class AdminOverview(BaseModel):
    generated_at: UtcDatetime
    projects: ProjectCounts
    labels: LabelCounts
    templates: TemplateCounts
    printers: PrinterCounts
    stations: StationCounts
    integrations: IntegrationCounts
    prints: Prints
    imports: Imports
    attention: List[Attention]


def _count(session: Session, model) -> int:
    return session.exec(select(func.count()).select_from(model)).one()


def _template_printer_ids(template) -> list[int]:
    """Printers a template reaches — the rule printing and Printers → Used by apply."""
    return template.printer_ids or [template.printer_id]


def _place(project: str, hall: str) -> str:
    return f'{project} › {hall}'


class _Findings:
    """What needs attention. A kind with nothing affected is left out."""

    def __init__(self) -> None:
        self._found: dict[AttentionKind, Attention] = {}

    def flag(self, kind: AttentionKind, items: list[AttentionItem], *, count: Optional[int] = None,
             severity: Optional[Severity] = None) -> None:
        total = len(items) if count is None else count
        if total:
            section, default = _KINDS[kind]
            self._found[kind] = Attention(kind=kind, severity=severity or default, section=section, count=total,
                                          items=items[:ITEM_CAP])

    def listed(self) -> list[Attention]:
        declared = (self._found[kind] for kind in _KINDS if kind in self._found)
        return sorted(declared, key=lambda entry: entry.severity != 'warn')  # stable: warnings, then notes


def _discipline_gaps(session: Session, findings: _Findings) -> None:
    """Disciplines that cannot print, or whose trunks cannot. Labels are reached
    by index seeks per discipline (EXISTS, missing Trunk#) and never scanned."""
    holds_labels = select(Label.id).where(Label.discipline_id == Discipline.id).exists()
    untemplated = session.exec(
        select(Discipline.id, Discipline.name, DataHall.name.label('hall'), Project.name.label('project'),
               holds_labels.label('holds_labels'))
        .join(DataHall, DataHall.id == Discipline.data_hall_id).join(Project, Project.id == DataHall.project_id)
        .where(Discipline.template_id.is_(None))
        .order_by(Project.name, DataHall.name, Discipline.name, Discipline.id)).all()
    untemplated.sort(key=lambda d: not d.holds_labels)  # stable: the ones operators already hit come first
    findings.flag(
        'discipline_without_template',
        [AttentionItem(id=d.id, name=d.name, context=_place(d.project, d.hall)) for d in untemplated],
        # An empty shell blocks nobody yet; with labels, Print answers "no template assigned".
        severity='warn' if any(d.holds_labels for d in untemplated) else 'info')

    # Same definition as DisciplineDTO.missing_trunk_count: only linked legs are expected to carry Trunk#.
    missing_trunk = (select(func.count()).select_from(Label)
                     .where(Label.discipline_id == Discipline.id, Label.trunk_no.is_(None)).scalar_subquery())
    legs = session.exec(
        select(Discipline.id, Discipline.name, DataHall.name.label('hall'), Project.name.label('project'),
               missing_trunk.label('missing'))
        .join(DataHall, DataHall.id == Discipline.data_hall_id).join(Project, Project.id == DataHall.project_id)
        .where(Discipline.trunk_discipline_id.is_not(None))
        .order_by(Project.name, DataHall.name, Discipline.name, Discipline.id)).all()
    findings.flag(
        'legs_missing_trunk_no',
        [AttentionItem(id=d.id, name=d.name, context=_place(d.project, d.hall), count=d.missing)
         for d in sorted(legs, key=lambda d: -d.missing) if d.missing])

    # The trunk discipline is the one to fix; count is how many leg disciplines print with it.
    leg, trunk = aliased(Discipline), aliased(Discipline)
    trunks = session.exec(
        select(trunk.id, trunk.name, DataHall.name.label('hall'), Project.name.label('project'),
               func.count(leg.id).label('legs'))
        .select_from(leg).join(trunk, trunk.id == leg.trunk_discipline_id)
        .join(DataHall, DataHall.id == trunk.data_hall_id).join(Project, Project.id == DataHall.project_id)
        .where(trunk.template_id.is_(None)).group_by(trunk.id)
        .order_by(Project.name, DataHall.name, trunk.name, trunk.id)).all()
    findings.flag(
        'trunk_discipline_without_template',
        [AttentionItem(id=d.id, name=d.name, context=_place(d.project, d.hall), count=d.legs) for d in trunks])


def _integrations(session: Session, findings: _Findings, project_names: dict[int, str]) -> IntegrationCounts:
    integrations = session.exec(select(Integration.id, Integration.name).order_by(Integration.name, Integration.id)).all()
    integration_names = {i.id: i.name for i in integrations}
    keys = {'scoped': 0, 'scoped_enabled': 0, 'legacy': 0, 'legacy_enabled': 0}
    can_authenticate = set()
    for integration_id, enabled, n in session.exec(
            select(ApiKey.integration_id, ApiKey.enabled, func.count())
            .group_by(ApiKey.integration_id, ApiKey.enabled)).all():
        kind = 'legacy' if integration_id is None else 'scoped'
        keys[kind] += n
        if enabled:
            keys[kind + '_enabled'] += n
            can_authenticate.add(integration_id)
    findings.flag('integration_without_enabled_key',
                  [AttentionItem(id=i.id, name=i.name) for i in integrations if i.id not in can_authenticate])

    policies = session.exec(select(
        ProjectPrintPolicy.integration_id, ProjectPrintPolicy.external_project_id,
        ProjectPrintPolicy.external_project_name, ProjectPrintPolicy.tds_project_id,
        ProjectPrintPolicy.cable_default_printer_id, ProjectPrintPolicy.id)).all()
    cable_printers = dict(session.exec(
        select(ProjectPrinterAssignment.policy_id, func.count())
        .where(ProjectPrinterAssignment.purpose == 'cable_labels')
        .group_by(ProjectPrinterAssignment.policy_id)).all())

    def item(policy, count: Optional[int] = None) -> AttentionItem:
        # Named as Printers → Used by names it: FloorHub's name, else the linked project, else the raw id.
        name = (policy.external_project_name or project_names.get(policy.tds_project_id)
                or policy.external_project_id)
        return AttentionItem(id=policy.integration_id, name=name,
                             context=integration_names.get(policy.integration_id, ''), count=count)

    def by_name(items: list[AttentionItem]) -> list[AttentionItem]:
        return sorted(items, key=lambda entry: (entry.context, entry.name))

    # Cable-label requests for an unlinked policy are refused (binding_missing).
    findings.flag('policy_unbound', by_name([item(p) for p in policies if p.tds_project_id is None]))
    # With cable printers but no default, a request that names no printer is refused (default_missing).
    # A policy without cable printers (QR only) has nothing to default to and is left alone.
    findings.flag('policy_without_cable_default', by_name([
        item(p, cable_printers[p.id]) for p in policies
        if p.cable_default_printer_id is None and cable_printers.get(p.id)]))

    return IntegrationCounts(total=len(integrations), policies=len(policies), scoped_keys=keys['scoped'],
                             scoped_keys_enabled=keys['scoped_enabled'], legacy_keys=keys['legacy'],
                             legacy_keys_enabled=keys['legacy_enabled'])


def _prints(session: Session, findings: _Findings, now: datetime) -> Prints:
    since_24h, since_7d = now - timedelta(hours=24), now - timedelta(days=7)
    first_day = now.date() - timedelta(days=CHART_DAYS - 1)
    days = {stamp: PrintDay(day=stamp)
            for stamp in (str(first_day + timedelta(days=n)) for n in range(CHART_DAYS))}
    last_24h, last_7d = PrintWindow(), PrintWindow()
    # One pass over the week's slice of the ts index feeds both windows and the chart.
    day = func.date(PrintLog.ts).label('day')
    in_last_24h = func.sum(case((PrintLog.ts >= since_24h, 1), else_=0))
    for stamp, status, total, last_day in session.exec(
            select(day, PrintLog.status, func.count(), in_last_24h)
            .where(PrintLog.ts >= since_7d).group_by(day, PrintLog.status)).all():
        bucket = _BUCKET.get(status)
        for window, n in ((last_7d, total), (last_24h, last_day or 0)):
            window.attempts += n
            if bucket:
                setattr(window, bucket, getattr(window, bucket) + n)
        # The rolling week reaches back into an eighth date; the chart keeps the seven whole days.
        if (charted := days.get(stamp)) is not None:
            charted.attempts += total
            charted.sent += total if status == 'ok' else 0
            charted.failed += total if status in _FAILED else 0

    columns = (PrintLog.id, PrintLog.ts, PrintLog.status, PrintLog.error, PrintLog.printer_name, PrintLog.station_id,
               PrintLog.station_name, PrintLog.project_id, PrintLog.project_name, PrintLog.operator,
               PrintLog.label_kind, PrintLog.template_name, PrintLog.left_text, PrintLog.right_text)
    newest = (PrintLog.ts.desc(), PrintLog.id.desc())
    # Not limited to the week on purpose: LIMIT walks the ts index from its newest
    # end and stops, and a quiet week should still show the last prints.
    recent = [PrintRow(**r._mapping) for r in session.exec(
        select(*columns).order_by(*newest).limit(RECENT_PRINTS)).all()]
    failures = [PrintRow(**r._mapping) for r in session.exec(
        select(*columns).where(PrintLog.ts >= since_7d, PrintLog.status != 'ok')
        .order_by(*newest).limit(RECENT_FAILURES)).all()]

    # The last day's failures per printer, each with its latest message. History
    # has no printer id, only the name snapshot ('' on legacy API rows).
    latest = (select(func.max(PrintLog.id).label('latest_id'), func.count().label('failed'))
              .where(PrintLog.ts >= since_24h, PrintLog.status.in_(_FAILED))
              .group_by(PrintLog.printer_name).subquery())
    by_printer = sorted(
        session.exec(select(PrintLog.printer_name, PrintLog.error, latest.c.failed)
                     .join(latest, PrintLog.id == latest.c.latest_id)).all(),
        key=lambda r: (-r.failed, r.printer_name))
    # Errors and unknown outcomes; a refused API request reached no printer and is not a failed print.
    findings.flag('print_failures_24h',
                  [AttentionItem(name=r.printer_name, context=r.error, count=r.failed) for r in by_printer],
                  count=last_24h.errors + last_24h.uncertain)

    return Prints(last_24h=last_24h, last_7d=last_7d, by_day=list(days.values()),
                  last_at=recent[0].ts if recent else None,  # the newest row is the all-time latest
                  recent=recent, recent_failures=failures)


def _waiting_in_carts(session: Session, findings: _Findings, station_names: dict[int, str]) -> None:
    """Sent-but-unconfirmed labels wait in a cart for someone to check the printer;
    until then they also block imports and deleting their discipline."""
    def station(session_id: str) -> str:
        # Station carts are namespaced ``station:<id>:<hash>`` (auth_station.cart_sid).
        parts = session_id.split(':', 2)
        if len(parts) == 3 and parts[0] == 'station' and parts[1].isdigit():
            return station_names.get(int(parts[1]), '')
        return ''

    uncertain = CartItem.status == 'uncertain'
    waiting = session.exec(select(func.count()).select_from(CartItem).where(uncertain)).one()
    newest = session.exec(select(CartItem.id, CartItem.session_id, CartItem.left_text, CartItem.right_text)
                          .where(uncertain).order_by(CartItem.id.desc()).limit(ITEM_CAP)).all()
    findings.flag('cart_uncertain',
                  [AttentionItem(id=c.id, name=c.left_text or c.right_text, context=station(c.session_id))
                   for c in newest],
                  count=waiting)


def _recent_imports(session: Session) -> list[ImportRow]:
    rows = session.exec(
        select(Import.id, Import.filename, Import.uploaded_at, Import.rows, Import.skipped,
               Discipline.id.label('discipline_id'), Discipline.name.label('discipline_name'),
               DataHall.name.label('data_hall_name'), Project.id.label('project_id'),
               Project.name.label('project_name'))
        .join(Discipline, Import.discipline_id == Discipline.id)
        .join(DataHall, Discipline.data_hall_id == DataHall.id)
        .join(Project, DataHall.project_id == Project.id)
        .order_by(Import.uploaded_at.desc(), Import.id.desc()).limit(RECENT_IMPORTS)).all()
    return [ImportRow(**r._mapping) for r in rows]


def build_overview(session: Session, now: datetime) -> AdminOverview:
    findings = _Findings()

    printers = session.exec(select(Printer.id, Printer.name, Printer.protocol).order_by(Printer.name, Printer.id)).all()
    cable = [p for p in printers if p.protocol != 'brother_ql']  # Brother QL prints QR labels; all else is cable
    templates = session.exec(select(Template.id, Template.name, Template.printer_id, Template.printer_ids)
                             .order_by(Template.name, Template.id)).all()
    reached = {printer_id for t in templates for printer_id in _template_printer_ids(t)}
    in_use = set(session.exec(
        select(Discipline.template_id).where(Discipline.template_id.is_not(None)).distinct()).all())
    unused = [t for t in templates if t.id not in in_use]
    findings.flag('cable_printer_without_template',
                  [AttentionItem(id=p.id, name=p.name) for p in cable if p.id not in reached])
    findings.flag('template_unused', [AttentionItem(id=t.id, name=t.name) for t in unused])

    stations = session.exec(select(Station.id, Station.display_name, Station.username, Station.enabled)
                            .order_by(Station.display_name, Station.id)).all()
    station_names = {s.id: s.display_name for s in stations}
    limited = set(session.exec(select(StationProject.station_id).distinct()).all()) & set(station_names)
    on_a_station = set(session.exec(select(StationPrinter.printer_id).distinct()).all())
    if stations:
        # Once stations exist, a printer on none of them cannot be chosen in Print or Kiosk.
        findings.flag('cable_printer_without_station',
                      [AttentionItem(id=p.id, name=p.name) for p in cable if p.id not in on_a_station])
        findings.flag('station_disabled', [AttentionItem(id=s.id, name=s.display_name, context=s.username)
                                           for s in stations if not s.enabled])
    elif printers:
        # Without any station, Print and Kiosk are open to whoever reaches the server.
        findings.flag('no_stations', [], count=1)

    projects = session.exec(select(Project.id, Project.name, Project.require_rfid).order_by(Project.name, Project.id)).all()
    rfid_projects = [p for p in projects if p.require_rfid]
    if rfid_projects and not rfid.configured():  # reads the environment only, never the directory
        findings.flag('rfid_not_configured', [AttentionItem(id=p.id, name=p.name) for p in rfid_projects])

    _discipline_gaps(session, findings)
    integrations = _integrations(session, findings, {p.id: p.name for p in projects})
    prints = _prints(session, findings, now)
    _waiting_in_carts(session, findings, station_names)

    return AdminOverview(
        generated_at=now,
        projects=ProjectCounts(total=len(projects), halls=_count(session, DataHall),
                               disciplines=_count(session, Discipline), require_rfid=len(rfid_projects)),
        # Unfiltered on purpose: SQLite answers it from the smallest index; a join or WHERE would scan.
        labels=LabelCounts(total=_count(session, Label)),
        templates=TemplateCounts(total=len(templates), unused=len(unused)),
        printers=PrinterCounts(total=len(printers), cable=len(cable), qr=len(printers) - len(cable)),
        stations=StationCounts(total=len(stations), enabled=sum(1 for s in stations if s.enabled),
                               limited=len(limited), login_required=bool(stations)),
        integrations=integrations,
        prints=prints,
        imports=Imports(total=_count(session, Import), recent=_recent_imports(session)),
        attention=findings.listed(),
    )


@router.get('/overview', response_model=AdminOverview)
def overview(session: Session = Depends(get_session)) -> AdminOverview:
    return build_overview(session, _now())
