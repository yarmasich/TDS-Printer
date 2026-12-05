"""A station can be limited to chosen projects; with none chosen it sees all.

The limit is enforced by the server: another project's halls, disciplines and
labels are invisible to a limited station (404, like a missing row), not just
hidden by the UI."""
from unittest.mock import patch

import pytest
from sqlmodel import select

from app.api import cart
from app.api import print as direct
from app.auth_station import cart_sid
from app.models import CartItem, DataHall, Discipline, Label, Project, Station
from test_cart_jobs import db  # noqa: F401  (fixture)
from test_stations import admin, client, login  # noqa: F401  (fixture)


@pytest.fixture
def other(db):
    """A second project with one label whose cable number repeats project P's."""
    s = db[0]
    project = Project(name='Other'); s.add(project); s.commit()
    hall = DataHall(project_id=project.id, name='OH'); s.add(hall); s.commit()
    disc = Discipline(data_hall_id=hall.id, name='OD', template_id=1); s.add(disc); s.commit()
    label = Label(discipline_id=disc.id, left_text='CBL#1.0', bundle='7'); s.add(label); s.commit()
    return project.id, hall.id, disc.id, label.id


def station(client, username, project_ids=None):
    body = {'username': username, 'display_name': username.title(), 'password': 'password123', 'printer_ids': [1]}
    if project_ids is not None:
        body['project_ids'] = project_ids
    response = client.post('/api/stations', headers=admin(), json=body)
    assert response.status_code == 200, response.text
    return response.json()


def test_a_station_records_its_projects(client, other):
    other_id = other[0]
    assert station(client, 'all')['projects'] == []
    limited = station(client, 'limited', [other_id])
    assert limited['projects'] == [{'id': other_id, 'name': 'Other'}]
    url = f"/api/stations/{limited['id']}"
    assert client.patch(url, headers=admin(), json={'project_ids': [1, other_id]}).json()['projects'] == [
        {'id': other_id, 'name': 'Other'}, {'id': 1, 'name': 'P'}]
    assert client.patch(url, headers=admin(), json={'project_ids': []}).json()['projects'] == []
    assert client.patch(url, headers=admin(), json={'project_ids': [999]}).status_code == 422
    assert client.get('/api/station-auth/me', headers=login(client, 'limited')).json()['projects'] == []


def test_a_limited_station_sees_only_its_projects(client, other):
    other_id, other_hall, other_disc, _ = other
    station(client, 'limited', [1]); station(client, 'all')
    limited, everything = login(client, 'limited'), login(client, 'all')
    names = lambda url, h: [row['name'] for row in client.get(url, headers=h).json()]
    assert names('/api/projects', limited) == ['P']
    assert names('/api/halls', limited) == ['H']
    assert names(f'/api/halls?project_id={other_id}', limited) == []
    assert names('/api/disciplines', limited) == ['D']
    assert names(f'/api/disciplines?data_hall_id={other_hall}', limited) == []
    for headers in (everything, admin()):
        assert names('/api/projects', headers) == ['Other', 'P']
        assert sorted(names('/api/disciplines', headers)) == ['D', 'OD']
    assert client.get('/api/labels/count', headers=limited).json() == {'labels': 2}
    assert client.get('/api/labels/count', headers=admin()).json() == {'labels': 3}


def test_another_projects_labels_are_out_of_reach(client, other):
    other_id, _, other_disc, other_label = other
    station(client, 'limited', [1])
    limited = login(client, 'limited')
    hits = lambda params, h: [hit['project_name'] for hit in
                              client.get('/api/labels/search', params=params, headers=h).json()['hits']]
    assert hits({'q': '1.0'}, limited) == ['P']
    assert sorted(hits({'q': '1.0'}, admin())) == ['Other', 'P']
    assert hits({'q': '1.0', 'project_id': other_id}, limited) == []
    assert client.get('/api/labels/bundles', params={'discipline_id': other_disc}, headers=limited).status_code == 404
    assert client.get('/api/labels/by-bundle', params={'discipline_id': other_disc, 'bundle': '7'},
                      headers=limited).status_code == 404
    with patch('app.calibration.render_preview_png', return_value=b'png'):
        assert client.get(f'/api/labels/{other_label}/preview', headers=limited).status_code == 404
        assert client.get('/api/labels/1/preview', headers=limited).status_code == 200
    assert client.post('/api/cart', headers=limited, json={'sid': 's', 'label_id': other_label}).status_code == 404
    with patch.object(direct, 'render_and_send') as send:
        assert client.post('/api/print', headers=limited, json={'label_id': other_label}).status_code == 404
        assert send.call_count == 0
        assert client.post('/api/print', headers=limited, json={'label_id': 1}).status_code == 200


def test_a_cart_item_queued_before_the_limit_is_not_printed(client, db, other):
    s = db[0]
    created = station(client, 'limited', [1])
    limited = login(client, 'limited')
    assert client.post('/api/cart', headers=limited, json={'sid': 's', 'label_id': 1}).status_code == 200
    row = s.get(Station, created['id'])
    s.add(CartItem(session_id=cart_sid('s', row), label_id=other[3], left_text='CBL#1.0', right_text=''))
    s.commit()
    with patch.object(cart, 'render_and_send') as send:
        result = client.post('/api/cart/print', headers=limited, json={'sid': 's'}).json()
    assert send.call_count == 1 and result['ok'] == 1
    assert ['not available on this station' in e['error'] for e in result['errors']] == [True]
    s.expire_all()
    # Back in the queue with the reason, never left claimed as "printing".
    [left] = [i for i in s.exec(select(CartItem)).all() if i.label_id == other[3]]
    assert left.status == 'queued' and 'not available on this station' in left.error


def test_deleting_a_project_a_station_is_limited_to_is_refused(client, other):
    station(client, 'limited', [other[0]])
    response = client.delete(f'/api/projects/{other[0]}', headers=admin())
    assert response.status_code == 409 and 'Limited' in response.json()['detail']


def test_migration_keeps_stations_unlimited(monkeypatch, tmp_path):
    from alembic import command
    from test_scoped_routing_migration import migrate_engine
    engine, cfg = migrate_engine(monkeypatch, tmp_path)
    command.upgrade(cfg, 'a6c2e8f41d73')
    with engine.begin() as c:
        c.exec_driver_sql("INSERT INTO station(id,username,display_name,password_hash,enabled,session_version) "
                          "VALUES (1,'s','S','x',1,'v')")
    command.upgrade(cfg, 'head')
    with engine.begin() as c:
        assert c.exec_driver_sql('SELECT count(*) FROM stationproject').scalar() == 0
    command.downgrade(cfg, 'a6c2e8f41d73')
    with engine.connect() as c:
        assert c.exec_driver_sql('SELECT count(*) FROM station').scalar() == 1
    engine.dispose()
