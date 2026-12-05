"""Admin station provisioning and separate operator sign-in."""
import secrets
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, ConfigDict
from sqlalchemy import Integer, cast, delete, func, update
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select
from ..auth_admin import require_admin
from ..auth_station import (OperatorCredentials, create_station_token, hash_password,
                            verify_password, resolve_operator, stations_required)
from ..db import get_session
from ..importer import begin_label_mutation
from ..login_limits import LoginLimiter
from ..models import (CLAIM_EXPIRY, CartItem, Printer, PrintLog, Project, Station, StationPrinter,
                      StationProject)
from ..station_routing import allowed_printers

router = APIRouter(prefix='/api/stations', tags=['stations'], dependencies=[Depends(require_admin)])
auth_router = APIRouter(prefix='/api/station-auth', tags=['station-auth'])
login_limiter = LoginLimiter()

class StationCreate(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=False)
    username: str = Field(min_length=1, max_length=100)
    display_name: str = Field(min_length=1, max_length=200)
    password: str = Field(min_length=8, max_length=256)
    printer_ids: list[int] = Field(min_length=1)
    # Empty: every project.
    project_ids: list[int] = Field(default_factory=list)
    default_printer_id: int | None = None
    enabled: bool = True

class StationPatch(BaseModel):
    model_config = ConfigDict(extra='forbid')
    username: str | None = Field(default=None, min_length=1, max_length=100)
    display_name: str | None = Field(default=None, min_length=1, max_length=200)
    password: str | None = Field(default=None, min_length=8, max_length=256)
    printer_ids: list[int] | None = Field(default=None, min_length=1)
    project_ids: list[int] | None = None
    default_printer_id: int | None = None
    enabled: bool | None = None

class Login(BaseModel):
    username: str = Field(max_length=100)
    password: str = Field(max_length=256)

def dto(row, db):
    return dict(id=row.id, username=row.username, display_name=row.display_name, enabled=row.enabled,
                default_printer_id=row.default_printer_id,
                allowed_printers=[dict(id=printer.id, name=printer.name)
                                  for printer in allowed_printers(db, row.id).values()],
                projects=[dict(id=project.id, name=project.name) for project in db.exec(
                    select(Project).join(StationProject).where(StationProject.station_id == row.id)
                    .order_by(Project.name)).all()])


def _replace_projects(row, db, project_ids):
    desired = set(project_ids)
    with db.no_autoflush:
        found = set(db.exec(select(Project.id).where(Project.id.in_(desired))).all()) if desired else set()
    if found != desired:
        raise HTTPException(422, 'Projects must exist')
    for link in db.exec(select(StationProject).where(StationProject.station_id == row.id)).all():
        if link.project_id in desired:
            desired.remove(link.project_id)
        else:
            db.delete(link)
    db.add_all([StationProject(station_id=row.id, project_id=project_id) for project_id in desired])


def save(row, db, printer_ids=None, *, default_changed=False, project_ids=None):
    if not row.username.strip() or not row.display_name.strip():
        raise HTTPException(422, 'Username and station name cannot be blank')
    row.username = row.username.strip()
    row.display_name = row.display_name.strip()
    db.add(row)
    try:
        if printer_ids is not None or default_changed or project_ids is not None:
            db.flush()
            # Serialize configuration replacements even when station fields are unchanged.
            db.execute(update(Station).where(Station.id == row.id).values(id=Station.id))
        if printer_ids is not None:
            desired = set(printer_ids)
            with db.no_autoflush:
                printers = db.exec(select(Printer).where(Printer.id.in_(desired))).all()
            if len(printers) != len(desired) or any(printer.protocol == 'brother_ql' for printer in printers):
                raise HTTPException(422, 'Allowed printers must be existing cable label printers')
            existing = db.exec(select(StationPrinter).where(StationPrinter.station_id == row.id)).all()
            for assignment in existing:
                if assignment.printer_id in desired:
                    desired.remove(assignment.printer_id)
                else:
                    db.delete(assignment)
            db.add_all([StationPrinter(station_id=row.id, printer_id=printer_id) for printer_id in desired])
        if project_ids is not None:
            _replace_projects(row, db, project_ids)
        if row.default_printer_id is not None and (printer_ids is not None or default_changed):
            db.flush()
            if not db.get(StationPrinter, (row.id, row.default_printer_id)):
                if default_changed:
                    raise HTTPException(422, 'Default printer must be allowed on this station')
                row.default_printer_id = None
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, 'Station username already exists or printer is unavailable') from exc
    db.refresh(row)
    return dto(row, db)

@router.get('')
def list_stations(db: Session = Depends(get_session)):
    return [dto(row, db) for row in db.exec(select(Station).order_by(Station.display_name)).all()]

def _unused_id(db) -> int:
    """An id past every station and past every id a history row or a cart still names.

    SQLite hands a deleted station's id to the next one when it was the
    highest. delete_station clears what names it, but a request of that
    station already under way (a print on the wire, a label being queued)
    writes under the old id afterwards; the next station must not see it.
    """
    rest = func.substr(CartItem.session_id, len('station:') + 1)  # cart_sid: "station:<id>:<hash>"
    in_carts = cast(func.substr(rest, 1, func.instr(rest, ':') - 1), Integer)
    return 1 + max(db.exec(select(func.max(Station.id))).one() or 0,
                   db.exec(select(func.max(PrintLog.station_id))).one() or 0,
                   db.exec(select(func.max(in_carts)).where(CartItem.session_id.startswith('station:'))).one() or 0)

@router.post('')
def create_station(body: StationCreate, db: Session = Depends(get_session)):
    values = body.model_dump(exclude={'password', 'printer_ids', 'project_ids'})
    password_hash = hash_password(body.password)
    # BEGIN IMMEDIATE: two creates at once must not pick the same id.
    begin_label_mutation(db)
    return save(Station(**values, id=_unused_id(db), password_hash=password_hash, session_version=secrets.token_hex(16)), db,
                body.printer_ids, default_changed=True, project_ids=body.project_ids)

@router.patch('/{station_id}')
def update_station(station_id: int, body: StationPatch, db: Session = Depends(get_session)):
    row = db.get(Station, station_id)
    if not row:
        raise HTTPException(404, 'Station not found')
    values = body.model_dump(exclude_unset=True)
    if any(value is None for key, value in values.items() if key != "default_printer_id"):
        raise HTTPException(422, 'Station fields cannot be null')
    values.pop('printer_ids', None)
    values.pop('project_ids', None)
    password = values.pop('password', None)
    if password:
        row.password_hash = hash_password(password)
    # Revoke old tokens on password changes or disabling (including later re-enabling).
    if password or values.get('enabled') is False:
        row.session_version = secrets.token_hex(16)
    for key, value in values.items():
        setattr(row, key, value)
    return save(row, db, body.printer_ids,
                default_changed="default_printer_id" in values, project_ids=body.project_ids)

@router.delete('/{station_id}', status_code=204)
def delete_station(station_id: int, db: Session = Depends(get_session)) -> Response:
    """Deletes a station, enabled or not, in one transaction.

    Its allowed printers and projects go (explicitly: an older database may
    lack the ON DELETE CASCADE), and so do the rows waiting in its carts,
    uncertain ones included (history already holds what was sent). Its print
    history stays under its name with the id cleared, so a later station that
    SQLite gives the same id never sees it. Tokens signed for it are refused
    from now on: the lookup by id fails, and a new station on the same id has
    a new session_version.

    Refused for the last station (without one, Print and Kiosk open without
    a sign-in), and while one of its print jobs is running: deleting the cart under a
    live job would lose what it is still sending. A claim nobody renewed for
    CLAIM_EXPIRY is an interrupted job (the cart's own sweep says so) and goes.
    """
    try:
        # BEGIN IMMEDIATE: no cart can be claimed between the check and the delete.
        begin_label_mutation(db)
        row = db.get(Station, station_id)
        if not row:
            raise HTTPException(404, 'Station not found')
        # Without a station Print and Kiosk open without a sign-in: the last one stays.
        if db.exec(select(Station.id).where(Station.id != station_id).limit(1)).first() is None:
            raise HTTPException(409, "Can't delete the last station: Print and Kiosk would open "
                                     'without sign-in. Add another station first.')
        # Station carts are namespaced "station:<id>:<hash>" (auth_station.cart_sid).
        carts = CartItem.session_id.startswith(f'station:{station_id}:', autoescape=True)
        live = datetime.now(timezone.utc) - CLAIM_EXPIRY
        if db.exec(select(CartItem.id).where(carts, CartItem.status == 'printing',
                                             CartItem.claimed_at >= live).limit(1)).first() is not None:
            raise HTTPException(409, f'{row.display_name} is printing right now. '
                                     'Wait for its print job to finish, then delete the station.')
        db.exec(delete(CartItem).where(carts))
        db.exec(delete(StationPrinter).where(StationPrinter.station_id == station_id))
        db.exec(delete(StationProject).where(StationProject.station_id == station_id))
        db.exec(update(PrintLog).where(PrintLog.station_id == station_id).values(station_id=None))
        db.delete(row)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return Response(status_code=204)

@auth_router.get('/status')
def status(db: Session = Depends(get_session)):
    return {'required': stations_required(db)}

@auth_router.post('/login')
def login(body: Login, request: Request, db: Session = Depends(get_session)):
    client = request.client.host if request.client else 'unknown'
    retry = login_limiter.retry_after(client)
    if retry:
        raise HTTPException(429, 'Too many login attempts. Try again later.', headers={'Retry-After': str(retry)})
    station = db.exec(select(Station).where(Station.username == body.username.strip())).first()
    # Do the expensive hash even for missing users to reduce account enumeration.
    valid = verify_password(body.password, station.password_hash) if station else (hash_password(body.password) and False)
    if not valid or not station.enabled:
        raise HTTPException(401, 'Invalid username or password')
    return {'access_token': create_station_token(station), 'token_type': 'bearer', 'station': dto(station, db)}

@auth_router.get('/me')
def me(db: Session = Depends(get_session), credentials: OperatorCredentials = None):
    return dto(resolve_operator(db, credentials, station_only=True), db)
