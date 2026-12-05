from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from fastapi.responses import JSONResponse
from pydantic import ConfigDict
from typing import Literal
from .. import printer_device_status
from pydantic import BaseModel, ValidationError
from sqlalchemy.exc import IntegrityError
from sqlalchemy import func, or_, update
from sqlmodel import Session, select

from ..auth_admin import require_admin
from ..auth_station import require_reader
from ..db import get_session
from ..models import (DataHall, Discipline, Integration, PrintLog, Printer, Project, ProjectPrinterAssignment,
                      ProjectPrintPolicy, Station, StationPrinter, Template)
from ..printer import PING_BUSY, PrintError, ping_printer, render_and_send
from ..schemas import MaterialCalibration, PrinterInput, PrinterPatch

class RedactedPrinterRoute(APIRoute):
    def get_route_handler(self):
        original = super().get_route_handler()
        async def handler(request):
            try:
                return await original(request)
            except RequestValidationError:
                return JSONResponse(status_code=422, content={'detail': 'Invalid printer settings'})
        return handler


class PrinterRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    ip: str
    port: int
    notes: str
    protocol: str
    dpi: int
    model: str
    material_calibrations: dict
    snmp_enabled: bool
    snmp_port: int
    snmp_version: Literal['1', '2c'] = '1'
    snmp_community_configured: bool = False
    snmp_source: Literal['inherited', 'custom'] = 'inherited'
    qr_media_id: str
    qr_label_length_mm: int


def public_printer(printer):
    result = PrinterRead.model_validate(printer)
    result.snmp_version = '2c' if printer.model in printer_device_status.PANDUIT_SNMP_DESCRIPTIONS else '1'
    result.snmp_community_configured = printer.snmp_community is not None
    result.snmp_source = 'custom' if result.snmp_community_configured else 'inherited'
    return result


router = APIRouter(prefix="/api/printers", tags=["printers"], route_class=RedactedPrinterRoute)


def _commit(session: Session, detail: str) -> None:
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(409, detail) from exc


class PingResult(BaseModel):
    printer_id: int
    ok: bool
    ms: Optional[float] = None
    error: str = ""
    # The printer's own state where SNMP reports it; null when it does not.
    device_status: Optional[dict] = None


class TestPrintResult(BaseModel):
    ok: bool
    log_id: Optional[int] = None
    template_used: Optional[str] = None
    detail: str = ""


@router.get("", response_model=List[PrinterRead], dependencies=[Depends(require_admin)])
def list_printers(session: Session = Depends(get_session)) -> List[Printer]:
    return [public_printer(p) for p in session.exec(select(Printer).order_by(Printer.name)).all()]


# Important: declare this BEFORE the catch-all ``/{printer_id}`` so FastAPI
# doesn't try to parse "ping-all" as an int.
@router.get("/ping-all", response_model=List[PingResult], dependencies=[Depends(require_admin)])
def ping_all(session: Session = Depends(get_session)) -> List[PingResult]:
    """Ping every printer. Used by the admin page to render status badges."""
    out: List[PingResult] = []
    for p in session.exec(select(Printer)).all():
        ok, ms, err = ping_printer(p.ip, p.port)
        out.append(PingResult(printer_id=p.id, ok=ok, ms=ms, error=err))
    return out


class UsageTemplate(BaseModel):
    id: int
    name: str
    main: bool  # the template's default printer, not just an allowed one


class UsageDiscipline(BaseModel):
    id: int
    name: str
    hall: str
    project: str
    template: str


class UsageStation(BaseModel):
    id: int
    name: str
    default: bool
    enabled: bool


class UsageIntegration(BaseModel):
    integration: str
    project: str
    purpose: Literal['cable_labels', 'qr_labels']
    default: bool


class PrinterUsage(BaseModel):
    printer_id: int
    printer_name: str
    templates: List[UsageTemplate]
    disciplines: List[UsageDiscipline]
    stations: List[UsageStation]
    integrations: List[UsageIntegration]


@router.get("/usage", response_model=List[PrinterUsage], dependencies=[Depends(require_admin)])
def printer_usage(session: Session = Depends(get_session)) -> List[PrinterUsage]:
    """What each printer is tied to, for the admin list. A template reaches the
    printers in ``printer_ids`` (or its ``printer_id`` alone), as printing does."""
    templates = session.exec(select(Template).order_by(Template.name)).all()
    rows = session.exec(
        select(Discipline, DataHall, Project)
        .join(DataHall, DataHall.id == Discipline.data_hall_id)
        .join(Project, Project.id == DataHall.project_id)
        .where(Discipline.template_id.is_not(None))
        .order_by(Project.name, DataHall.name, Discipline.name)
    ).all()
    stations = session.exec(select(Station).order_by(Station.display_name)).all()
    allowed = {(sp.station_id, sp.printer_id) for sp in session.exec(select(StationPrinter)).all()}
    integrations = {i.id: i.name for i in session.exec(select(Integration)).all()}
    projects = {p.id: p.name for p in session.exec(select(Project)).all()}
    policies = {p.id: p for p in session.exec(select(ProjectPrintPolicy)).all()}
    assignments = session.exec(select(ProjectPrinterAssignment).order_by(ProjectPrinterAssignment.id)).all()

    out: List[PrinterUsage] = []
    for printer in session.exec(select(Printer).order_by(Printer.name)).all():
        own = [t for t in templates if printer.id in (t.printer_ids or [t.printer_id])]
        names = {t.id: t.name for t in own}
        usage_integrations = []
        for a in assignments:
            policy = policies.get(a.policy_id)
            if a.printer_id != printer.id or policy is None:
                continue
            default = (policy.cable_default_printer_id if a.purpose == 'cable_labels'
                       else policy.qr_default_printer_id) == printer.id
            usage_integrations.append(UsageIntegration(
                integration=integrations.get(policy.integration_id, '?'),
                project=policy.external_project_name or projects.get(policy.tds_project_id) or policy.external_project_id,
                purpose=a.purpose, default=default))
        out.append(PrinterUsage(
            printer_id=printer.id, printer_name=printer.name,
            templates=[UsageTemplate(id=t.id, name=t.name, main=t.printer_id == printer.id) for t in own],
            disciplines=[UsageDiscipline(id=d.id, name=d.name, hall=h.name, project=p.name, template=names[d.template_id])
                         for d, h, p in rows if d.template_id in names],
            stations=[UsageStation(id=s.id, name=s.display_name, default=s.default_printer_id == printer.id,
                                   enabled=s.enabled)
                      for s in stations if (s.id, printer.id) in allowed],
            integrations=usage_integrations,
        ))
    return out


@router.get("/{printer_id}", response_model=PrinterRead, dependencies=[Depends(require_admin)])
def get_printer(printer_id: int, session: Session = Depends(get_session)) -> Printer:
    p = session.get(Printer, printer_id)
    if not p:
        raise HTTPException(404, "Printer not found")
    return public_printer(p)


@router.post("", response_model=PrinterRead, dependencies=[Depends(require_admin)])
def create_printer(p: PrinterInput, session: Session = Depends(get_session)) -> Printer:
    row = Printer(**p.persistence_values())
    session.add(row)
    _commit(session, "Printer name already exists")
    session.refresh(row)
    return public_printer(row)


def _used_by_template(session: Session, printer_id: int) -> bool:
    members = func.json_each(Template.printer_ids).table_valued("value")
    contains = select(members.c.value).where(members.c.value == printer_id).exists()
    return session.exec(select(Template.id).where(or_(Template.printer_id == printer_id, contains)).limit(1)).first() is not None


@router.put("/{printer_id}", response_model=PrinterRead, dependencies=[Depends(require_admin)])
def update_printer(
    printer_id: int, patch: PrinterPatch, session: Session = Depends(get_session)
) -> Printer:
    existing = session.get(Printer, printer_id)
    if not existing:
        raise HTTPException(404, "Printer not found")
    try:
        updated = PrinterInput.model_validate({**existing.model_dump(), **patch.model_dump(exclude_unset=True)})
    except ValidationError as exc:
        raise HTTPException(422, "Invalid printer settings") from None
    if (existing.protocol == 'brother_ql') != (updated.protocol == 'brother_ql'):
        session.execute(update(Printer).where(Printer.id == printer_id).values(id=Printer.id))
        if (_used_by_template(session, printer_id)
                or session.exec(select(StationPrinter).where(StationPrinter.printer_id == printer_id)).first() is not None):
            raise HTTPException(409, 'Reassign cable templates and stations before changing to or from Brother')
    # Calibration is edited through its dedicated pair endpoint, never through
    # a potentially stale full printer form. Changing hardware invalidates it.
    updated.material_calibrations = {sku: MaterialCalibration.model_validate(value) for sku, value in existing.material_calibrations.items()}
    if updated.model != existing.model or updated.ip != existing.ip or updated.port != existing.port:
        updated.material_calibrations = {}
    # Pair saves and settings edits must both compare their read snapshot.
    # In particular, assigning {} to an originally empty ORM field would not
    # issue an UPDATE for it, leaving a concurrently saved correction attached
    # to newly selected hardware.
    snapshot = {name: getattr(existing, name) for name in PrinterInput.model_fields}
    try:
        result = session.execute(
            update(Printer).where(
                Printer.id == printer_id,
                *(getattr(Printer, name) == value for name, value in snapshot.items()),
            ).values(**updated.persistence_values()).execution_options(synchronize_session=False)
        )
        if result.rowcount != 1:
            session.rollback()
            raise HTTPException(409, "Printer settings or calibration changed elsewhere; reload and try again")
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(409, "Printer name already exists") from exc
    session.refresh(existing)
    return public_printer(existing)


@router.delete("/{printer_id}", dependencies=[Depends(require_admin)])
def delete_printer(printer_id: int, session: Session = Depends(get_session)) -> dict:
    session.execute(update(Printer).where(Printer.id == printer_id).values(id=Printer.id))
    p = session.get(Printer, printer_id)
    if not p:
        raise HTTPException(404, "Printer not found")
    if _used_by_template(session, printer_id):
        raise HTTPException(409, "Printer has templates assigned; reassign them before deleting")
    if session.exec(select(StationPrinter).where(StationPrinter.printer_id == printer_id)).first() is not None:
        raise HTTPException(409, "Printer has stations assigned; reassign them before deleting")
    if session.exec(select(ProjectPrinterAssignment.id).where(ProjectPrinterAssignment.printer_id == printer_id)).first() is not None:
        raise HTTPException(409, "Printer is assigned to integration projects; remove assignments before deleting")
    session.delete(p)
    _commit(session, "Printer is still referenced and cannot be deleted")
    return {"deleted": printer_id}


@router.get("/{printer_id}/ping", response_model=PingResult, dependencies=[Depends(require_reader)])
def ping(printer_id: int, session: Session = Depends(get_session)) -> PingResult:
    """TCP-connect check plus the printer's SNMP state. Sends no print bytes.

    A DP4600H with its head open still accepts TCP, so reachability alone reads
    "online" while the next job is held. SNMP never touches the 9100 socket, so
    it is read even while this server holds that socket for a job; it is
    skipped only when the printer is unreachable, where it would just time out.
    The 5 s display cache lets every tablet poll one printer for one read.
    """
    p = session.get(Printer, printer_id)
    if not p:
        raise HTTPException(404, "Printer not found")
    ok, ms, err = ping_printer(p.ip, p.port)
    status = None
    if ok or err == PING_BUSY:
        status = printer_device_status.device_status(p.id, p.ip, p.model, enabled=p.snmp_enabled,
                                                      port=p.snmp_port, community_override=p.snmp_community)
    return PingResult(printer_id=printer_id, ok=ok, ms=ms, error=err, device_status=status)


@router.post(
    "/{printer_id}/test-print",
    response_model=TestPrintResult,
    dependencies=[Depends(require_admin)],
)
def test_print(
    printer_id: int, session: Session = Depends(get_session)
) -> TestPrintResult:
    """Render a real label and send it to this printer to verify protocol.

    Picks the first template bound to this printer — that's the only way to
    get correct raster dimensions without asking the operator. If the printer
    has no template assigned yet, returns 400 (assign one in Admin → Templates).
    """
    printer = session.get(Printer, printer_id)
    if not printer:
        raise HTTPException(404, "Printer not found")

    if printer.protocol == 'brother_ql':
        raise HTTPException(400, 'Use Admin → QR labels to preview and send a Brother test label')
    template = session.exec(
        select(Template).where(Template.printer_id == printer_id).order_by(Template.id)
    ).first()
    if not template:
        raise HTTPException(
            400,
            f"No template is bound to '{printer.name}'. Create one in Admin → "
            "Templates so we know the label geometry to test with.",
        )

    left = f"TEST {printer.protocol.upper()}"
    right = printer.name[:20]
    log = PrintLog(
        template_name=template.name,
        printer_ip=f"{printer.ip}:{printer.port}",
        printer_name=printer.name,
        operator="admin",
        reason="TEST PRINTER",
        left_text=left,
        right_text=right,
    )
    try:
        render_and_send(template, printer, left, right, "admin", "TEST PRINTER")
    except PrintError as e:
        log.status = "uncertain" if e.uncertain else "error"
        log.error = str(e)
        session.add(log)
        session.commit()
        raise HTTPException(502, f"Test print failed: {e}")

    session.add(log)
    session.commit()
    session.refresh(log)
    return TestPrintResult(ok=True, log_id=log.id, template_used=template.name)


@router.put("/{printer_id}/calibration/{sku}", response_model=PrinterRead, dependencies=[Depends(require_admin)])
def save_calibration(printer_id: int, sku: str, correction: MaterialCalibration, session: Session = Depends(get_session)):
    from ..materials import get_material
    printer = session.get(Printer, printer_id)
    if not printer:
        raise HTTPException(404, "Printer not found")
    if printer.model == "custom" or printer.protocol not in ("jscript", "ezpl"):
        raise HTTPException(400, "Select a Panduit model profile before calibrating")
    try:
        material = get_material(sku)
    except KeyError as exc:
        raise HTTPException(404, "Material not found") from exc
    if not material.supported:
        raise HTTPException(400, material.limitation)
    # Compare-and-swap prevents concurrent saves for different SKUs from losing
    # each other's corrections. A concurrent hardware edit must also conflict.
    old = printer.material_calibrations
    result = session.execute(
        update(Printer).where(
            Printer.id == printer_id, Printer.material_calibrations == old,
            Printer.model == printer.model, Printer.ip == printer.ip, Printer.port == printer.port,
        ).values(material_calibrations={**old, material.sku: correction.model_dump()})
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        session.rollback()
        raise HTTPException(409, "Printer calibration changed elsewhere; reload and try again")
    _commit(session, "Could not save calibration")
    session.refresh(printer)
    return public_printer(printer)


@router.get("/{printer_id}/status", dependencies=[Depends(require_admin)])
def printer_status(printer_id: int, session: Session = Depends(get_session)):
    printer = session.get(Printer, printer_id)
    if printer is None:
        raise HTTPException(404, "Printer not found")
    config = printer_device_status.DeviceStatusConfig.from_printer(printer)
    ip, port = printer.ip, printer.port
    metadata = public_printer(printer)
    online, _, error = ping_printer(ip, port)
    connection_state = 'reachable' if online else ('busy' if error == PING_BUSY else 'unreachable')
    status = printer_device_status.device_status(config.printer_id, config.ip, config.model,
        enabled=config.enabled, port=config.port, community_override=config.community)
    return dict(printer_id=printer_id, online=online, connection_state=connection_state, device_status=status,
        snmp_enabled=metadata.snmp_enabled, snmp_port=metadata.snmp_port,
        snmp_version=metadata.snmp_version, snmp_source=metadata.snmp_source,
        qr_defaults={'media_id': metadata.qr_media_id, 'label_length_mm': metadata.qr_label_length_mm})
