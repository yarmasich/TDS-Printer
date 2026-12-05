"""Admin → Printers shows what each printer is tied to: the templates that
print on it, the disciplines (and their projects) using those templates, the
stations allowed to use it, and the integration projects assigned to it."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlmodel import SQLModel, Session, create_engine

from app.api import printers
from app.auth_admin import require_admin
from app.db import get_session
from app.models import (DataHall, Discipline, Integration, Printer, Project, ProjectPrinterAssignment,
                        ProjectPrintPolicy, Station, StationPrinter, Template)


@pytest.fixture
def client(tmp_path):
    engine = create_engine(f'sqlite:///{tmp_path}/usage.db', connect_args={'check_same_thread': False})
    SQLModel.metadata.create_all(engine)
    with Session(engine) as s:
        qc, trunk, spare, qr = (Printer(name=n, ip='192.0.2.1') for n in ('QC', 'Trunk', 'Spare', 'QR'))
        qr.protocol = 'brother_ql'
        s.add_all([qc, trunk, spare, qr]); s.commit()
        legs_tpl = Template(name='R150X150', printer_id=qc.id, bytes_per_row=80, height=200)
        trunk_tpl = Template(name='S200X400', printer_id=trunk.id, printer_ids=[trunk.id, qc.id],
                             bytes_per_row=80, height=200)
        s.add_all([legs_tpl, trunk_tpl]); s.commit()
        project = Project(name='Nscale Barstow'); s.add(project); s.commit()
        hall = DataHall(name='Building 2', project_id=project.id); s.add(hall); s.commit()
        s.add_all([Discipline(name='16K-NS-SC', data_hall_id=hall.id, template_id=legs_tpl.id),
                   Discipline(name='16K-NS-SC-Trunk', data_hall_id=hall.id, template_id=trunk_tpl.id),
                   Discipline(name='No template', data_hall_id=hall.id)])
        station = Station(username='plano1', display_name='Plano1', password_hash='x', session_version='1',
                          default_printer_id=qc.id)
        s.add(station); s.commit()
        s.add_all([StationPrinter(station_id=station.id, printer_id=qc.id),
                   StationPrinter(station_id=station.id, printer_id=spare.id)])
        s.add(Integration(id='i1', name='FloorHub'))
        s.add(ProjectPrintPolicy(id='p1', integration_id='i1', external_project_id='42',
                                 external_project_name='Barstow', cable_default_printer_id=qc.id))
        s.add_all([ProjectPrinterAssignment(policy_id='p1', purpose='cable_labels', printer_id=qc.id),
                   ProjectPrinterAssignment(policy_id='p1', purpose='qr_labels', printer_id=qr.id)])
        s.commit()
    app = FastAPI(); app.include_router(printers.router)
    def sessions():
        with Session(engine) as session: yield session
    app.dependency_overrides[get_session] = sessions
    with TestClient(app) as c:
        assert c.get('/api/printers/usage').status_code == 401
        app.dependency_overrides[require_admin] = lambda: None
        yield c
    engine.dispose()


def usage(client):
    response = client.get('/api/printers/usage')
    assert response.status_code == 200, response.text
    return {u['printer_name']: u for u in response.json()}


def test_templates_and_their_disciplines(client):
    qc = usage(client)['QC']
    # Main for its own template; also allowed by the trunk template.
    assert qc['templates'] == [{'id': 1, 'name': 'R150X150', 'main': True},
                               {'id': 2, 'name': 'S200X400', 'main': False}]
    assert [(d['project'], d['hall'], d['name'], d['template']) for d in qc['disciplines']] == [
        ('Nscale Barstow', 'Building 2', '16K-NS-SC', 'R150X150'),
        ('Nscale Barstow', 'Building 2', '16K-NS-SC-Trunk', 'S200X400')]


def test_stations_and_integrations(client):
    by_name = usage(client)
    assert by_name['QC']['stations'] == [{'id': 1, 'name': 'Plano1', 'default': True, 'enabled': True}]
    assert by_name['Spare']['stations'] == [{'id': 1, 'name': 'Plano1', 'default': False, 'enabled': True}]
    assert by_name['QC']['integrations'] == [
        {'integration': 'FloorHub', 'project': 'Barstow', 'purpose': 'cable_labels', 'default': True}]
    assert by_name['QR']['integrations'] == [
        {'integration': 'FloorHub', 'project': 'Barstow', 'purpose': 'qr_labels', 'default': False}]


def test_a_printer_nothing_points_at(client):
    spare = usage(client)['Spare']
    assert (spare['templates'], spare['disciplines'], spare['integrations']) == ([], [], [])
    assert list(usage(client)) == ['QC', 'QR', 'Spare', 'Trunk']  # every printer, by name
