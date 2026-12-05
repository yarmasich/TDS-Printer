"""Admin → Overview paints from one request: what is set up, what needs
attention, how printing went and what was imported. It reads the database
only — never a printer, never the RFID directory — and never writes."""
import sqlite3
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlmodel import SQLModel, Session, create_engine

from app import printer_device_status, printer_reachability, rfid
from app.api import admin_overview, history, printers
from app.auth_admin import create_admin_token, require_admin
from app.auth_station import create_station_token
from app.db import get_session
from app.models import (ApiKey, CartItem, DataHall, Discipline, Import, Integration, Label, Printer, PrintLog,
                        Project, ProjectPrinterAssignment, ProjectPrintPolicy, Station, StationPrinter,
                        StationProject, Template)

URL = '/api/admin/overview'
NOW = datetime(2026, 12, 4, 12, 0, tzinfo=timezone.utc)
ZERO = {'attempts': 0, 'sent': 0, 'errors': 0, 'uncertain': 0, 'denied': 0}
NO_PRINTS = {'attempts': 0, 'sent': 0, 'failed': 0}
WEEK = ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']


def admin():
    return {'Authorization': 'Bearer ' + create_admin_token('admin')}


def ago(**delta):
    return NOW - timedelta(**delta)


class Site:
    """One database behind a bare app: the overview plus the two endpoints it must agree with."""

    def __init__(self, engine, client, path):
        self.engine, self.client, self.path = engine, client, path

    def add(self, *rows):
        with Session(self.engine) as s:
            s.add_all(rows)
            s.commit()

    def overview(self):
        response = self.client.get(URL, headers=admin())
        assert response.status_code == 200, response.text
        return response.json()

    def attention(self):
        return {entry['kind']: entry for entry in self.overview()['attention']}

    def statements(self):
        seen = []

        def record(_conn, _cursor, statement, *_):
            seen.append(statement)
        event.listen(self.engine, 'before_cursor_execute', record)
        try:
            self.overview()
        finally:
            event.remove(self.engine, 'before_cursor_execute', record)
        return seen


@pytest.fixture
def site(tmp_path, monkeypatch):
    monkeypatch.setenv('ADMIN_USERNAME', 'admin')
    monkeypatch.setenv('ADMIN_PASSWORD', 'admin-password')
    monkeypatch.setenv('ADMIN_JWT_SECRET', 'test-secret-with-enough-entropy-123456789')
    monkeypatch.setattr(admin_overview, '_now', lambda: NOW)
    monkeypatch.setattr(rfid, 'configured', lambda: True)

    def network(*_args, **_kwargs):
        raise AssertionError('The overview must not reach a printer or the RFID directory')
    # On top of conftest's socket guard: the named ways this server talks to devices.
    monkeypatch.setattr(printers, 'ping_printer', network)
    monkeypatch.setattr(printer_device_status, 'device_status', network)
    monkeypatch.setattr(printer_reachability, 'printer_status', network)
    monkeypatch.setattr(printer_reachability, 'printer_statuses', network)
    monkeypatch.setattr(rfid, 'resolve_employee', network)

    path = f'{tmp_path}/overview.db'
    # A short lock timeout: a request that tried to write would fail at once instead of hanging.
    engine = create_engine(f'sqlite:///{path}', connect_args={'check_same_thread': False, 'timeout': 0.2})
    SQLModel.metadata.create_all(engine)
    app = FastAPI()
    app.include_router(admin_overview.router)
    app.include_router(printers.router)
    app.include_router(history.router, dependencies=[Depends(require_admin)])

    def sessions():
        with Session(engine) as session:
            yield session
    app.dependency_overrides[get_session] = sessions
    with TestClient(app) as client:
        yield Site(engine, client, path)
    engine.dispose()


def log(id, when, status='ok', **fields):
    return PrintLog(id=id, ts=when, status=status, **fields)


@pytest.fixture
def seeded(site):
    """A small estate with exactly one example of every setup gap."""
    site.add(
        # QC prints legs; Trunk is on no station; Spare is in no template; QR is a Brother.
        Printer(id=1, name='QC', ip='192.0.2.1', protocol='jscript', snmp_community='s3cret-community'),
        Printer(id=2, name='Trunk', ip='192.0.2.2', protocol='jscript'),
        Printer(id=3, name='Spare', ip='192.0.2.3'),
        Printer(id=4, name='QR', ip='192.0.2.4', protocol='brother_ql'),
        # R150X150 reaches QC the legacy way (printer_id alone); S200X400 reaches Trunk only as an extra printer.
        Template(id=1, name='R150X150', printer_id=1, bytes_per_row=80, height=200),
        Template(id=2, name='S200X400', printer_id=1, printer_ids=[1, 2], bytes_per_row=80, height=200),
        Template(id=3, name='Old layout', printer_id=1, bytes_per_row=80, height=200),
        Project(id=1, name='Barstow'),
        Project(id=2, name='Starbase', require_rfid=True),
        DataHall(id=1, project_id=1, name='Building 2'),
        DataHall(id=2, project_id=2, name='DH1'),
        Discipline(id=1, data_hall_id=1, name='16K-NS-SC', template_id=1),
        Discipline(id=2, data_hall_id=1, name='Trunks'),
        Discipline(id=3, data_hall_id=1, name='Legs', template_id=1, trunk_discipline_id=2),
        Discipline(id=4, data_hall_id=2, name='GPU-MS'),
        Discipline(id=5, data_hall_id=2, name='Spine', template_id=2),
        Discipline(id=6, data_hall_id=2, name='Legs done', template_id=1, trunk_discipline_id=5),
        *(Label(discipline_id=1, left_text=f'CBL#1.{n}') for n in range(3)),
        *(Label(discipline_id=3, left_text=f'CBL#2.{n}', trunk_no=trunk) for n, trunk in enumerate(['1', '1', None, None])),
        Label(discipline_id=4, left_text='GPU 1'),
        Label(discipline_id=6, left_text='CBL#9.1', trunk_no='9'),
        Station(id=1, username='plano1', display_name='Plano1', password_hash='pw-hash-secret', session_version='1',
                default_printer_id=1),
        Station(id=2, username='old', display_name='Old desk', password_hash='pw-hash-secret', session_version='1',
                enabled=False),
        StationPrinter(station_id=1, printer_id=1), StationPrinter(station_id=1, printer_id=3),
        StationPrinter(station_id=2, printer_id=1),
        StationProject(station_id=1, project_id=1),
        Integration(id='i1', name='FloorHub'),
        Integration(id='i2', name='Inventory'),
        ApiKey(id=1, name='legacy on', prefix='aaa', key_hash='key-hash-secret'),
        ApiKey(id=2, name='legacy off', prefix='bbb', key_hash='key-hash-secret', enabled=False),
        ApiKey(id=3, name='fh live', prefix='ccc', key_hash='key-hash-secret', integration_id='i1'),
        ApiKey(id=4, name='fh old', prefix='ddd', key_hash='key-hash-secret', integration_id='i1', enabled=False),
        ApiKey(id=5, name='inv old', prefix='eee', key_hash='key-hash-secret', integration_id='i2', enabled=False),
        ProjectPrintPolicy(id='p1', integration_id='i1', external_project_id='42', external_project_name='Barstow FH',
                           tds_project_id=1, cable_default_printer_id=1),
        ProjectPrintPolicy(id='p2', integration_id='i1', external_project_id='43'),
        ProjectPrintPolicy(id='p3', integration_id='i1', external_project_id='44', tds_project_id=2),
        ProjectPrinterAssignment(policy_id='p1', purpose='cable_labels', printer_id=1),
        ProjectPrinterAssignment(policy_id='p1', purpose='qr_labels', printer_id=4),
        ProjectPrinterAssignment(policy_id='p3', purpose='cable_labels', printer_id=1),
        ProjectPrinterAssignment(policy_id='p3', purpose='cable_labels', printer_id=2),
        ProjectPrinterAssignment(policy_id='p3', purpose='qr_labels', printer_id=4),
        ProjectPrinterAssignment(policy_id='p2', purpose='qr_labels', printer_id=4),   # QR only: needs no cable default
        CartItem(id=1, session_id='sid', left_text='CBL#7.0'),
        CartItem(id=2, session_id='station:1:abc', left_text='CBL#7.1', status='uncertain'),
        CartItem(id=3, session_id='sid', left_text='CBL#7.2', status='uncertain'),
        Import(id=1, discipline_id=1, filename='a.xlsx', uploaded_at=ago(days=10), rows=3),
        Import(id=2, discipline_id=3, filename='b.xlsx', uploaded_at=ago(days=9), rows=4),
        Import(id=3, discipline_id=4, filename='c.xlsx', uploaded_at=ago(days=8), rows=1),
        Import(id=4, discipline_id=1, filename='d.xlsx', uploaded_at=ago(days=2), rows=3),
        Import(id=5, discipline_id=3, filename='e.xlsx', uploaded_at=ago(days=1), rows=4, skipped=2),
        Import(id=6, discipline_id=4, filename='f.xlsx', uploaded_at=ago(hours=1), rows=1),
        log(1, ago(days=30)),
        log(2, ago(days=6, hours=23)),                      # 27 Nov 13:00: inside 7 days, before the 7 charted days
        log(3, ago(days=6)),
        log(4, ago(days=3, minutes=3)),
        log(5, ago(days=3, minutes=2)),
        log(6, ago(days=3, minutes=1), 'denied', operator='api:fh live', error='policy_missing'),
        log(7, ago(days=3), 'uncertain', printer_name='Trunk', error='No answer'),
        log(8, ago(hours=13)),                              # yesterday by date, inside the last 24 hours
        log(9, ago(hours=5), 'denied', operator='api:fh live', error='binding_missing'),
        log(10, ago(hours=4), 'sending', printer_name='QR', label_kind='qr'),
        log(11, ago(hours=3), 'uncertain', error='Timeout'),
        log(12, ago(hours=2), 'error', printer_name='QC', error='Paper out'),
        log(13, ago(hours=1), 'error', printer_name='QC', error='Cover open', station_id=1, station_name='Plano1',
            project_id=1, project_name='Barstow', operator='Olena', template_name='R150X150',
            left_text='CBL#1.1', right_text='CBL#1.2'),
        log(14, ago(minutes=30)),
    )
    return site


def test_admin_login_is_required_and_a_station_token_is_not_enough(site):
    station = Station(id=1, username='plano1', display_name='Plano1', password_hash='x', session_version='1')
    assert site.client.get(URL).status_code == 401
    assert site.client.get(URL, headers={'Authorization': 'Bearer nonsense'}).status_code == 401
    assert site.client.get(URL, headers={'Authorization': 'Bearer ' + create_station_token(station)}).status_code == 401
    assert site.client.get(URL, headers=admin()).status_code == 200


def test_the_application_serves_it_behind_admin_login(site):
    from app.main import app

    def sessions():
        with Session(site.engine) as session:
            yield session
    app.dependency_overrides[get_session] = sessions
    try:
        with TestClient(app) as client:
            assert client.get(URL).status_code == 401
            assert client.get(URL, headers=admin()).json()['attention'] == []
    finally:
        app.dependency_overrides.pop(get_session, None)


def test_an_empty_database_is_all_zeros_with_nothing_to_attend_to(site):
    assert site.overview() == {
        'generated_at': '2026-12-04T12:00:00Z',
        'projects': {'total': 0, 'halls': 0, 'disciplines': 0, 'require_rfid': 0},
        'labels': {'total': 0},
        'templates': {'total': 0, 'unused': 0},
        'printers': {'total': 0, 'cable': 0, 'qr': 0},
        'stations': {'total': 0, 'enabled': 0, 'limited': 0, 'login_required': False},
        'integrations': {'total': 0, 'policies': 0, 'scoped_keys': 0, 'scoped_keys_enabled': 0,
                         'legacy_keys': 0, 'legacy_keys_enabled': 0},
        'prints': {'last_24h': ZERO, 'last_7d': ZERO, 'by_day': [{'day': day, **NO_PRINTS} for day in WEEK],
                   'last_at': None, 'recent': [], 'recent_failures': []},
        'imports': {'total': 0, 'recent': []},
        'attention': [],
    }


def test_counts_what_is_set_up_and_splits_printers_by_purpose(seeded):
    body = seeded.overview()
    assert body['printers'] == {'total': 4, 'cable': 3, 'qr': 1}
    assert body['templates'] == {'total': 3, 'unused': 1}
    assert body['projects'] == {'total': 2, 'halls': 2, 'disciplines': 6, 'require_rfid': 1}
    assert body['labels'] == {'total': 9}
    assert body['stations'] == {'total': 2, 'enabled': 1, 'limited': 1, 'login_required': True}
    assert body['integrations'] == {'total': 2, 'policies': 3, 'scoped_keys': 3, 'scoped_keys_enabled': 1,
                                    'legacy_keys': 2, 'legacy_keys_enabled': 1}


def test_attention_lists_warnings_first_then_notes_each_with_its_section(seeded):
    assert [(a['kind'], a['severity'], a['section']) for a in seeded.overview()['attention']] == [
        ('print_failures_24h', 'warn', 'history'),
        ('cart_uncertain', 'warn', 'history'),
        ('cable_printer_without_template', 'warn', 'printers'),
        ('cable_printer_without_station', 'warn', 'printers'),
        ('discipline_without_template', 'warn', 'projects'),
        ('legs_missing_trunk_no', 'warn', 'projects'),
        ('trunk_discipline_without_template', 'warn', 'projects'),
        ('policy_unbound', 'warn', 'integrations'),
        ('integration_without_enabled_key', 'warn', 'integrations'),
        ('template_unused', 'info', 'templates'),
        ('station_disabled', 'info', 'stations'),
        ('policy_without_cable_default', 'info', 'integrations'),
    ]


def test_a_note_never_precedes_a_warning(site):
    # An empty discipline without a template is a note; it must not outrank an integration that cannot sign in.
    site.add(Project(id=1, name='P'), DataHall(id=1, project_id=1, name='H'), Discipline(id=1, data_hall_id=1, name='Shell'),
             Integration(id='i1', name='FloorHub'))
    assert [(a['kind'], a['severity']) for a in site.overview()['attention']] == [
        ('integration_without_enabled_key', 'warn'), ('discipline_without_template', 'info')]


def found(site, kind):
    entry = site.attention()[kind]
    return entry['count'], entry['items']


def test_cable_printers_no_template_or_no_station_can_reach(seeded):
    # The Brother (QR) printer needs neither, so it is never listed.
    assert found(seeded, 'cable_printer_without_template') == (1, [{'id': 3, 'name': 'Spare', 'context': '', 'count': None}])
    assert found(seeded, 'cable_printer_without_station') == (1, [{'id': 2, 'name': 'Trunk', 'context': '', 'count': None}])


def test_disciplines_without_a_template_put_the_ones_holding_labels_first(seeded):
    assert found(seeded, 'discipline_without_template') == (2, [
        {'id': 4, 'name': 'GPU-MS', 'context': 'Starbase › DH1', 'count': None},
        {'id': 2, 'name': 'Trunks', 'context': 'Barstow › Building 2', 'count': None}])


def test_a_discipline_without_a_template_is_only_a_note_while_it_holds_no_labels(site):
    site.add(Project(id=1, name='P'), DataHall(id=1, project_id=1, name='H'), Discipline(id=1, data_hall_id=1, name='Shell'))
    assert site.attention()['discipline_without_template']['severity'] == 'info'
    site.add(Label(discipline_id=1, left_text='CBL#1'))
    assert site.attention()['discipline_without_template']['severity'] == 'warn'


def test_linked_legs_missing_trunk_numbers_and_trunks_without_a_template(seeded):
    # Unlinked disciplines never carry Trunk#, and "Legs done" is complete with a templated trunk: neither is listed.
    assert found(seeded, 'legs_missing_trunk_no') == (1, [
        {'id': 3, 'name': 'Legs', 'context': 'Barstow › Building 2', 'count': 2}])
    # The trunk discipline is the one to fix; count is how many leg disciplines print with it.
    assert found(seeded, 'trunk_discipline_without_template') == (1, [
        {'id': 2, 'name': 'Trunks', 'context': 'Barstow › Building 2', 'count': 1}])


def test_projects_requiring_rfid_are_flagged_only_while_the_directory_is_not_configured(seeded, monkeypatch):
    assert 'rfid_not_configured' not in seeded.attention()
    monkeypatch.setattr(rfid, 'configured', lambda: False)
    entry = seeded.attention()['rfid_not_configured']
    assert (entry['severity'], entry['section'], entry['count']) == ('warn', 'projects', 1)
    assert entry['items'] == [{'id': 2, 'name': 'Starbase', 'context': '', 'count': None}]


def test_unused_templates_and_disabled_stations_are_notes(seeded):
    assert found(seeded, 'template_unused') == (1, [{'id': 3, 'name': 'Old layout', 'context': '', 'count': None}])
    assert found(seeded, 'station_disabled') == (1, [{'id': 2, 'name': 'Old desk', 'context': 'old', 'count': None}])


def test_printers_without_any_station_account_note_that_printing_is_open(site):
    site.add(Printer(id=1, name='QC', ip='192.0.2.1', protocol='jscript'),
             Template(id=1, name='T', printer_id=1, bytes_per_row=80, height=200),
             Project(id=1, name='P'), DataHall(id=1, project_id=1, name='H'),
             Discipline(id=1, data_hall_id=1, name='D', template_id=1))
    body = site.overview()
    assert body['stations'] == {'total': 0, 'enabled': 0, 'limited': 0, 'login_required': False}
    # No station yet means nothing is "missing a station": the one note covers it.
    assert body['attention'] == [{'kind': 'no_stations', 'severity': 'info', 'section': 'stations', 'count': 1, 'items': []}]


def test_integration_gaps_name_the_integration_to_open(seeded):
    # Policies have no page of their own, so id is the integration that holds them.
    assert found(seeded, 'policy_unbound') == (1, [{'id': 'i1', 'name': '43', 'context': 'FloorHub', 'count': None}])
    assert found(seeded, 'integration_without_enabled_key') == (1, [
        {'id': 'i2', 'name': 'Inventory', 'context': '', 'count': None}])
    # Only a policy that has cable printers can lack a default (p2 prints QR only); count is how many it has.
    assert found(seeded, 'policy_without_cable_default') == (1, [
        {'id': 'i1', 'name': 'Starbase', 'context': 'FloorHub', 'count': 2}])


def test_labels_with_an_unknown_outcome_name_the_station_holding_them(seeded):
    assert found(seeded, 'cart_uncertain') == (2, [
        {'id': 3, 'name': 'CBL#7.2', 'context': '', 'count': None},
        {'id': 2, 'name': 'CBL#7.1', 'context': 'Plano1', 'count': None}])


def test_failed_prints_of_the_last_day_are_grouped_by_printer_with_the_latest_error(seeded):
    # Errors and unknown outcomes count; refused API requests do not.
    assert found(seeded, 'print_failures_24h') == (4, [
        {'id': None, 'name': 'QC', 'context': 'Cover open', 'count': 2},
        {'id': None, 'name': '', 'context': 'Timeout', 'count': 1},
        {'id': None, 'name': 'QR', 'context': '', 'count': 1}])


def test_attention_items_are_capped_while_the_count_stays_true(site):
    site.add(Printer(id=1, name='QC', ip='192.0.2.1'),
             *(Template(id=n, name=f'T{n:02}', printer_id=1, bytes_per_row=80, height=200) for n in range(1, 26)))
    entry = site.attention()['template_unused']
    assert entry['count'] == 25
    assert [item['name'] for item in entry['items']] == [f'T{n:02}' for n in range(1, 21)]


def test_print_totals_for_the_last_day_and_week_use_historys_buckets_plus_denied(seeded):
    prints = seeded.overview()['prints']
    assert prints['last_24h'] == {'attempts': 7, 'sent': 2, 'errors': 2, 'uncertain': 2, 'denied': 1}
    # The 30-day-old print is in neither window.
    assert prints['last_7d'] == {'attempts': 13, 'sent': 6, 'errors': 2, 'uncertain': 3, 'denied': 2}
    assert prints['last_at'] == '2026-12-04T11:30:00Z'


def test_the_windows_include_their_first_second_and_nothing_older(site):
    site.add(log(1, ago(days=7, seconds=1)), log(2, ago(days=7)), log(3, ago(hours=24, seconds=1)), log(4, ago(hours=24)))
    prints = site.overview()['prints']
    assert (prints['last_24h']['attempts'], prints['last_7d']['attempts']) == (1, 3)


def test_prints_by_day_are_seven_utc_days_ending_today_with_empty_days_filled(seeded):
    assert seeded.overview()['prints']['by_day'] == [
        {'day': '2026-11-28', 'attempts': 1, 'sent': 1, 'failed': 0},
        {'day': '2026-11-29', **NO_PRINTS},
        {'day': '2026-11-30', **NO_PRINTS},
        {'day': '2026-12-01', 'attempts': 4, 'sent': 2, 'failed': 1},
        {'day': '2026-12-02', **NO_PRINTS},
        {'day': '2026-12-03', 'attempts': 1, 'sent': 1, 'failed': 0},
        {'day': '2026-12-04', 'attempts': 6, 'sent': 1, 'failed': 4},
    ]


def test_latest_prints_are_the_newest_eight_of_any_status(seeded):
    recent = seeded.overview()['prints']['recent']
    assert [row['id'] for row in recent] == [14, 13, 12, 11, 10, 9, 8, 7]
    assert recent[1] == {
        'id': 13, 'ts': '2026-12-04T11:00:00Z', 'status': 'error', 'error': 'Cover open', 'printer_name': 'QC',
        'station_id': 1, 'station_name': 'Plano1', 'project_id': 1, 'project_name': 'Barstow', 'operator': 'Olena',
        'label_kind': 'cable', 'template_name': 'R150X150', 'left_text': 'CBL#1.1', 'right_text': 'CBL#1.2'}


def test_recent_failures_are_the_newest_five_not_sent_within_the_week(seeded):
    failures = seeded.overview()['prints']['recent_failures']
    assert [(row['id'], row['status']) for row in failures] == [
        (13, 'error'), (12, 'error'), (11, 'uncertain'), (10, 'sending'), (9, 'denied')]


def test_an_old_failure_is_still_the_latest_print_but_no_longer_a_recent_failure(site):
    site.add(log(1, ago(days=30), 'error', printer_name='QC', error='Cover open'))
    prints = site.overview()['prints']
    assert [row['id'] for row in prints['recent']] == [1]
    assert prints['recent_failures'] == []
    assert prints['last_at'] == '2026-11-04T12:00:00Z'
    assert (prints['last_24h'], prints['last_7d']) == (ZERO, ZERO)
    assert site.overview()['attention'] == []


def test_recent_imports_are_the_newest_five_with_where_they_went(seeded):
    imports = seeded.overview()['imports']
    assert imports['total'] == 6
    assert [row['id'] for row in imports['recent']] == [6, 5, 4, 3, 2]
    assert imports['recent'][1] == {
        'id': 5, 'filename': 'e.xlsx', 'uploaded_at': '2026-12-03T12:00:00Z', 'rows': 4, 'skipped': 2,
        'discipline_id': 3, 'discipline_name': 'Legs', 'data_hall_name': 'Building 2',
        'project_id': 1, 'project_name': 'Barstow'}


def test_every_timestamp_says_it_is_utc(seeded):
    body = seeded.overview()
    stamps = [body['generated_at'], body['prints']['last_at'],
              *(row['ts'] for row in body['prints']['recent'] + body['prints']['recent_failures']),
              *(row['uploaded_at'] for row in body['imports']['recent'])]
    assert len(stamps) == 20 and all(stamp.endswith('Z') for stamp in stamps)


def test_a_timestamp_the_database_returns_without_an_offset_is_stamped_utc():
    # Older SQLModel versions hand SQLite datetimes back naive; newer ones already say UTC.
    row = dict(id=1, status='ok', error='', printer_name='', station_id=None, station_name='', project_id=None,
               project_name='', operator='', label_kind='cable', template_name='', left_text='', right_text='')
    naive = admin_overview.PrintRow(ts=datetime(2026, 12, 4, 11, 0), **row)
    plano = admin_overview.PrintRow(ts=datetime(2026, 12, 4, 5, 0, tzinfo=timezone(timedelta(hours=-6))), **row)
    assert '"ts":"2026-12-04T11:00:00Z"' in naive.model_dump_json()
    assert '"ts":"2026-12-04T11:00:00Z"' in plano.model_dump_json()


def test_the_number_of_queries_does_not_grow_with_the_data(seeded):
    before = len(seeded.statements())
    seeded.add(*(Discipline(id=100 + n, data_hall_id=1, name=f'Extra {n:02}', trunk_discipline_id=2 if n % 2 else None)
                 for n in range(20)),
               *(Label(discipline_id=100 + n, left_text=f'X{n}') for n in range(20)))
    assert len(seeded.statements()) == before
    attention = seeded.attention()
    untemplated = attention['discipline_without_template']
    assert (untemplated['count'], len(untemplated['items'])) == (22, 20)
    legs = attention['legs_missing_trunk_no']
    assert (legs['count'], legs['items'][0]['name'], legs['items'][0]['count']) == (11, 'Legs', 2)  # most missing first
    assert attention['trunk_discipline_without_template']['items'][0]['count'] == 11


def test_it_only_reads_and_does_not_wait_for_the_writer_lock(seeded):
    statements = seeded.statements()
    assert statements and all(statement.lstrip().upper().startswith('SELECT') for statement in statements)
    writer = sqlite3.connect(seeded.path, isolation_level=None)
    writer.execute('BEGIN IMMEDIATE')  # an import or a print job holding SQLite's single writer lock
    try:
        assert seeded.overview()['labels'] == {'total': 9}
    finally:
        writer.rollback()
        writer.close()


def test_no_secret_leaves_the_server(seeded):
    text = seeded.client.get(URL, headers=admin()).text
    for secret in ('s3cret-community', 'pw-hash-secret', 'key-hash-secret'):
        assert secret not in text


def test_it_agrees_with_print_history_and_with_printer_usage(seeded):
    body = seeded.overview()
    for window, since in (('last_24h', ago(hours=24)), ('last_7d', ago(days=7))):
        totals = seeded.client.get('/api/history/summary', headers=admin(),
                                   params={'since': since.isoformat()}).json()['totals']
        for bucket in ('attempts', 'sent', 'errors', 'uncertain'):
            assert body['prints'][window][bucket] == totals[bucket], (window, bucket)
    usage = seeded.client.get('/api/printers/usage', headers=admin()).json()
    cable = {1, 2, 3}
    attention = {entry['kind']: {item['id'] for item in entry['items']} for entry in body['attention']}
    assert attention['cable_printer_without_template'] == {u['printer_id'] for u in usage if not u['templates']} & cable
    assert attention['cable_printer_without_station'] == {u['printer_id'] for u in usage if not u['stations']} & cable
