"""DELETE /api/stations/{id}: the station, its configuration and its waiting
carts go; its print history stays under its name but no longer points at an
id SQLite may hand to the next station."""
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from sqlalchemy import event
from sqlmodel import select

from app.api import print as direct
from app.models import CartItem, PrintLog, Station, StationPrinter, StationProject
from test_cart_jobs import db  # noqa: F401  (fixture)
from test_stations import admin, client, create, login  # noqa: F401  (client is a fixture)


def cart_rows(session, prefix):
    session.expire_all()
    return session.exec(select(CartItem).where(CartItem.session_id.startswith(prefix))).all()


def add(client, headers, sid='sid', label_id=1):
    response = client.post('/api/cart', headers=headers, json={'sid': sid, 'label_id': label_id})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def no_cascade(db):  # noqa: F811
    """Foreign keys off on every new connection: a delete that leaned on ON
    DELETE CASCADE would leave the station's rows behind."""
    _, engine = db
    event.listen(engine, 'connect', lambda conn, _: conn.execute('PRAGMA foreign_keys=OFF'))
    engine.dispose()


def test_delete_removes_the_station_its_settings_and_its_waiting_carts_only(client, db, no_cascade):  # noqa: F811
    session, _ = db
    first = create(client)
    second = create(client, 'second')
    assert client.patch(f"/api/stations/{first['id']}", headers=admin(), json={'project_ids': [1]}).status_code == 200
    assert client.patch(f"/api/stations/{second['id']}", headers=admin(), json={'project_ids': [1]}).status_code == 200
    first_headers, second_headers = login(client), login(client, 'second')
    add(client, first_headers, 'tablet-a')
    add(client, first_headers, 'tablet-b', 2)
    uncertain = add(client, first_headers, 'tablet-b')
    add(client, second_headers, 'tablet-a')
    row = session.get(CartItem, uncertain['id'])
    row.status = 'uncertain'
    # A station whose id starts with the same digit must keep its cart.
    session.add_all([row, CartItem(session_id=f"station:{first['id']}1:other", label_id=1)])
    session.commit()

    response = client.delete(f"/api/stations/{first['id']}", headers=admin())

    assert response.status_code == 204, response.text
    assert response.content == b''
    session.expire_all()
    assert session.get(Station, first['id']) is None
    assert session.exec(select(StationPrinter).where(StationPrinter.station_id == first['id'])).all() == []
    assert session.exec(select(StationProject).where(StationProject.station_id == first['id'])).all() == []
    assert cart_rows(session, f"station:{first['id']}:") == []
    assert len(cart_rows(session, f"station:{second['id']}:")) == 1
    assert len(cart_rows(session, f"station:{first['id']}1:")) == 1
    assert len(cart_rows(session, 'sid')) == 2, 'the carts of an install without stations stay'
    assert session.exec(select(StationPrinter).where(StationPrinter.station_id == second['id'])).all() != []
    assert session.exec(select(StationProject).where(StationProject.station_id == second['id'])).all() != []
    assert [station['id'] for station in client.get('/api/stations', headers=admin()).json()] == [second['id']]
    assert client.get('/api/station-auth/me', headers=second_headers).status_code == 200


def test_held_token_is_refused_after_delete(client):
    create(client, 'keeper')  # the last station cannot be deleted
    station = create(client)
    headers = login(client)
    add(client, headers)
    assert client.delete(f"/api/stations/{station['id']}", headers=admin()).status_code == 204
    assert client.get('/api/station-auth/me', headers=headers).status_code == 401
    assert client.get('/api/cart', headers=headers, params={'sid': 'sid'}).status_code == 401
    assert client.post('/api/station-auth/login', json={'username': 'first', 'password': 'password123'}).status_code == 401


def test_history_stays_under_its_name_and_leaves_the_id_behind(client, db):  # noqa: F811
    session, _ = db
    other = create(client, 'other')
    station = create(client)
    headers = login(client)
    with patch.object(direct, 'render_and_send'):
        assert client.post('/api/print', headers=headers, json={'label_id': 1}).status_code == 200
        assert client.post('/api/print', headers=login(client, 'other'), json={'label_id': 1}).status_code == 200
    assert len(client.get('/api/cart/recent', headers=headers).json()) == 1

    assert client.delete(f"/api/stations/{station['id']}", headers=admin()).status_code == 204

    session.expire_all()
    logs = {log.station_name: log for log in session.exec(select(PrintLog)).all()}
    assert logs['First'].station_id is None
    assert logs['Other'].station_id == other['id']
    assert client.get('/api/history', headers=admin(), params={'station_id': station['id']}).json() == []


def test_a_new_station_given_the_same_id_inherits_neither_token_nor_history(client):
    create(client, 'keeper')  # the last station cannot be deleted
    old = create(client)
    old_headers = login(client)
    with patch.object(direct, 'render_and_send'):
        assert client.post('/api/print', headers=old_headers, json={'label_id': 1}).status_code == 200
    assert client.delete(f"/api/stations/{old['id']}", headers=admin()).status_code == 204

    new = create(client, 'first')  # the same username and password, too
    assert new['id'] == old['id'], 'SQLite reuses the highest rowid once it is free'
    assert client.get('/api/station-auth/me', headers=old_headers).status_code == 401
    new_headers = login(client)
    assert client.get('/api/station-auth/me', headers=new_headers).json()['id'] == old['id']
    assert client.get('/api/cart/recent', headers=new_headers).json() == []
    assert client.get('/api/history', headers=admin(), params={'station_id': new['id']}).json() == []
    assert len(client.get('/api/history', headers=admin()).json()) == 1


def test_a_disabled_station_can_be_deleted(client):
    create(client, 'keeper')
    station = create(client, enabled=False)
    assert client.delete(f"/api/stations/{station['id']}", headers=admin()).status_code == 204
    assert client.get('/api/station-auth/status').json() == {'required': True}


def test_the_last_station_cannot_be_deleted(client):
    # Without a station, Print and Kiosk open without a sign-in (owner, 2026-12-05:
    # keep test1; the last station is never deleted by accident).
    station = create(client)
    headers = login(client)

    response = client.delete(f"/api/stations/{station['id']}", headers=admin())

    assert response.status_code == 409
    assert response.json()['detail'] == (
        "Can't delete the last station: Print and Kiosk would open without sign-in. Add another station first.")
    assert client.get('/api/station-auth/status').json() == {'required': True}
    assert client.get('/api/station-auth/me', headers=headers).status_code == 200
    # With a second station it can go, and sign-in stays required.
    create(client, 'second')
    assert client.delete(f"/api/stations/{station['id']}", headers=admin()).status_code == 204
    assert client.get('/api/station-auth/status').json() == {'required': True}


def test_delete_waits_for_a_print_job_of_that_station(client, db):  # noqa: F811
    session, _ = db
    station = create(client)
    second = create(client, 'second')
    headers = login(client)
    item = add(client, headers)
    waiting = add(client, headers, label_id=2)
    other = add(client, login(client, 'second'))
    url = f"/api/stations/{station['id']}"
    # The second station is printing: that blocks its own delete, never this one's (below).
    printing = session.get(CartItem, other['id'])
    printing.status, printing.claimed_at = 'printing', datetime.now(timezone.utc)
    session.add(printing)
    session.commit()
    assert client.delete(f"/api/stations/{second['id']}", headers=admin()).status_code == 409

    row = session.get(CartItem, item['id'])
    row.status, row.claimed_at = 'printing', datetime.now(timezone.utc)
    session.add(row)
    session.commit()

    response = client.delete(url, headers=admin())

    assert response.status_code == 409
    assert response.json()['detail'] == (
        'First is printing right now. Wait for its print job to finish, then delete the station.')
    session.expire_all()
    assert session.get(Station, station['id']) is not None
    assert {row.id for row in cart_rows(session, f"station:{station['id']}:")} == {item['id'], waiting['id']}
    assert client.get('/api/station-auth/me', headers=headers).status_code == 200

    # A claim nobody renewed for five minutes is an interrupted job: it goes with the station.
    row = session.get(CartItem, item['id'])
    row.claimed_at = datetime.now(timezone.utc) - timedelta(minutes=6)
    session.add(row)
    session.commit()
    assert client.delete(url, headers=admin()).status_code == 204
    assert cart_rows(session, f"station:{station['id']}:") == []
    assert len(cart_rows(session, f"station:{second['id']}:")) == 1


def test_delete_is_admin_only_and_names_a_missing_station(client):
    create(client, 'keeper')  # the last station cannot be deleted
    station = create(client)
    headers = login(client)
    url = f"/api/stations/{station['id']}"
    assert client.delete(url).status_code == 401
    assert client.delete(url, headers=headers).status_code == 401
    missing = client.delete('/api/stations/999', headers=admin())
    assert missing.status_code == 404
    assert missing.json()['detail'] == 'Station not found'
    assert client.delete(url, headers=admin()).status_code == 204
    assert client.delete(url, headers=admin()).status_code == 404


def test_a_print_in_flight_across_the_delete_stays_with_the_deleted_station(client):
    create(client, 'keeper')  # the last station cannot be deleted
    """The tablet's print was already on the wire when the station was deleted:
    its history row lands under the old id after the detach. The next station
    must not be given that id."""
    old = create(client)
    headers = login(client)

    def send(*args, **kwargs):
        assert client.delete(f"/api/stations/{old['id']}", headers=admin()).status_code == 204

    with patch.object(direct, 'render_and_send', side_effect=send):
        assert client.post('/api/print', headers=headers, json={'label_id': 1}).status_code == 200

    new = create(client)
    assert new['id'] != old['id']
    assert client.get('/api/cart/recent', headers=login(client)).json() == []
    assert client.get('/api/history', headers=admin(), params={'station_id': new['id']}).json() == []
    assert [row['station_name'] for row in client.get('/api/history', headers=admin()).json()] == ['First']


def test_a_label_queued_in_flight_across_the_delete_stays_with_the_deleted_station(client):
    create(client, 'keeper')  # the last station cannot be deleted
    """The same for a label being queued when the station was deleted: the same
    tablet signed in to the next station must not find it in its batch."""
    from app.api import cart
    old = create(client)
    headers = login(client)
    queue = cart.trunks.labels_for

    def labels_for(*args, **kwargs):
        assert client.delete(f"/api/stations/{old['id']}", headers=admin()).status_code == 204
        return queue(*args, **kwargs)

    with patch.object(cart.trunks, 'labels_for', side_effect=labels_for):
        add(client, headers, 'tablet')

    new = create(client)
    assert new['id'] != old['id']
    assert client.get('/api/cart', headers=login(client), params={'sid': 'tablet'}).json() == []
