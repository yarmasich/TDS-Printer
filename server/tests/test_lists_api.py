"""Admin → Operators & reasons: the two pick lists Print and Kiosk offer under
"When printing". Adding an entry that is already there, or an empty one, is an
answer the admin can act on (409 / 422 with a plain sentence), never a 500;
what is stored is the text without the spaces around it. A typo is fixed by
renaming the entry, under the same rules."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlmodel import SQLModel, Session, create_engine, select

from app.api import auth_names, reasons
from app.auth_admin import create_admin_token
from app.db import get_session
from app.models import AuthName, Reason, Station

# (collection URL, the one field of an entry, what the API calls it, its model)
LISTS = [
    ('/api/reasons', 'text', 'Reason', Reason),
    ('/api/auth-names', 'name', 'Operator', AuthName),
]
EACH_LIST = pytest.mark.parametrize('url,field,noun,model', LISTS, ids=['reasons', 'operators'])


class Site:
    def __init__(self, engine, client):
        self.engine, self.client = engine, client

    def stored(self, model, field):
        with Session(self.engine) as s:
            return sorted(getattr(row, field) for row in s.exec(select(model)))


@pytest.fixture
def site(tmp_path, monkeypatch):
    monkeypatch.setenv('ADMIN_USERNAME', 'admin')
    monkeypatch.setenv('ADMIN_PASSWORD', 'admin-password')
    monkeypatch.setenv('ADMIN_JWT_SECRET', 'test-secret-with-enough-entropy-123456789')
    engine = create_engine(f'sqlite:///{tmp_path}/lists.db', connect_args={'check_same_thread': False})
    SQLModel.metadata.create_all(engine)
    app = FastAPI()
    app.include_router(reasons.router)
    app.include_router(auth_names.router)

    def sessions():
        with Session(engine) as session:
            yield session
    app.dependency_overrides[get_session] = sessions
    # A crash inside a route must show up as a 500 answer, not as a test error.
    with TestClient(app, raise_server_exceptions=False) as client:
        client.headers['Authorization'] = 'Bearer ' + create_admin_token('admin')
        yield Site(engine, client)
    engine.dispose()


def test_a_new_reason_keeps_its_response_shape(site):
    response = site.client.post('/api/reasons', json={'text': 'Damaged label'})
    assert response.status_code == 200, response.text
    assert response.json() == {'id': 1, 'text': 'Damaged label', 'sort_order': 0}
    assert site.client.get('/api/reasons').json() == [{'id': 1, 'text': 'Damaged label', 'sort_order': 0}]


def test_a_new_operator_keeps_its_response_shape(site):
    response = site.client.post('/api/auth-names', json={'name': 'Dana Reyes'})
    assert response.status_code == 200, response.text
    assert response.json() == {'id': 1, 'name': 'Dana Reyes'}
    assert site.client.get('/api/auth-names').json() == [{'id': 1, 'name': 'Dana Reyes'}]


@EACH_LIST
def test_adding_an_entry_twice_is_a_conflict_with_a_plain_message(site, url, field, noun, model):
    assert site.client.post(url, json={field: 'Rework'}).status_code == 200
    again = site.client.post(url, json={field: 'Rework'})
    assert again.status_code == 409, again.text
    assert again.json() == {'detail': f'{noun} already exists'}
    assert site.stored(model, field) == ['Rework']
    # The refused request left the session usable: the next add goes through.
    assert site.client.post(url, json={field: 'Wrong text'}).status_code == 200
    assert site.stored(model, field) == ['Rework', 'Wrong text']


@EACH_LIST
def test_the_spaces_around_an_entry_are_not_stored(site, url, field, noun, model):
    response = site.client.post(url, json={field: '  Rework \t'})
    assert response.status_code == 200, response.text
    assert response.json()[field] == 'Rework'
    assert site.stored(model, field) == ['Rework']
    # So the same words with spaces around them are the same entry.
    padded = site.client.post(url, json={field: ' Rework'})
    assert padded.status_code == 409, padded.text
    assert padded.json() == {'detail': f'{noun} already exists'}


@EACH_LIST
@pytest.mark.parametrize('blank', ['', '   ', '\t\n'])
def test_an_empty_entry_is_rejected(site, url, field, noun, model, blank):
    response = site.client.post(url, json={field: blank})
    assert response.status_code == 422, response.text
    assert isinstance(response.json()['detail'], str) and 'required' in response.json()['detail']
    assert site.stored(model, field) == []


@EACH_LIST
def test_an_entry_without_its_text_is_rejected(site, url, field, noun, model):
    assert site.client.post(url, json={}).status_code == 422
    assert site.client.post(url, json={field: None}).status_code == 422
    assert site.stored(model, field) == []


@EACH_LIST
def test_the_caller_cannot_choose_the_id(site, url, field, noun, model):
    first = site.client.post(url, json={field: 'Rework'}).json()
    second = site.client.post(url, json={field: 'Wrong text', 'id': first['id']})
    assert second.status_code == 200, second.text
    assert second.json()['id'] != first['id']
    assert site.stored(model, field) == ['Rework', 'Wrong text']


def test_reasons_keep_their_order_and_operators_stay_alphabetical(site):
    for body in ({'text': 'Wrong text', 'sort_order': 2}, {'text': 'Damaged label', 'sort_order': 1},
                 {'text': 'Rework'}):
        assert site.client.post('/api/reasons', json=body).status_code == 200
    assert [(r['text'], r['sort_order']) for r in site.client.get('/api/reasons').json()] == [
        ('Rework', 0), ('Damaged label', 1), ('Wrong text', 2)]
    for name in ('Mia', 'Abe', 'Zoe'):
        assert site.client.post('/api/auth-names', json={'name': name}).status_code == 200
    assert [a['name'] for a in site.client.get('/api/auth-names').json()] == ['Abe', 'Mia', 'Zoe']


@EACH_LIST
def test_an_entry_can_be_renamed(site, url, field, noun, model):
    created = site.client.post(url, json={field: 'Rewrok'}).json()
    renamed = site.client.patch(f"{url}/{created['id']}", json={field: '  Rework '})
    assert renamed.status_code == 200, renamed.text
    assert renamed.json() == {**created, field: 'Rework'}
    assert site.stored(model, field) == ['Rework']


@EACH_LIST
def test_a_rename_may_change_only_the_capitals(site, url, field, noun, model):
    created = site.client.post(url, json={field: 'rework'}).json()
    renamed = site.client.patch(f"{url}/{created['id']}", json={field: 'Rework'})
    assert renamed.status_code == 200, renamed.text
    # Saving an entry under the name it already has is not a conflict with itself.
    assert site.client.patch(f"{url}/{created['id']}", json={field: 'Rework'}).status_code == 200
    assert site.stored(model, field) == ['Rework']


@EACH_LIST
def test_a_rename_onto_another_entry_is_a_conflict_and_changes_nothing(site, url, field, noun, model):
    site.client.post(url, json={field: 'Rework'})
    other = site.client.post(url, json={field: 'Wrong text'}).json()
    clash = site.client.patch(f"{url}/{other['id']}", json={field: ' Rework '})
    assert clash.status_code == 409, clash.text
    assert clash.json() == {'detail': f'{noun} already exists'}
    assert site.stored(model, field) == ['Rework', 'Wrong text']
    assert site.client.patch(f"{url}/{other['id']}", json={field: 'Wrong label'}).status_code == 200


@EACH_LIST
def test_a_rename_to_nothing_is_rejected(site, url, field, noun, model):
    created = site.client.post(url, json={field: 'Rework'}).json()
    response = site.client.patch(f"{url}/{created['id']}", json={field: '   '})
    assert response.status_code == 422, response.text
    assert isinstance(response.json()['detail'], str) and 'required' in response.json()['detail']
    assert site.stored(model, field) == ['Rework']


@EACH_LIST
def test_renaming_or_deleting_a_missing_entry_is_not_found(site, url, field, noun, model):
    assert site.client.patch(f'{url}/99', json={field: 'Rework'}).status_code == 404
    assert site.client.delete(f'{url}/99').status_code == 404


def test_renaming_a_reason_keeps_its_place_in_the_order(site):
    created = site.client.post('/api/reasons', json={'text': 'Rewrok', 'sort_order': 3}).json()
    renamed = site.client.patch(f"/api/reasons/{created['id']}", json={'text': 'Rework'})
    assert renamed.json() == {'id': created['id'], 'text': 'Rework', 'sort_order': 3}


@EACH_LIST
def test_delete_still_answers_with_the_deleted_id(site, url, field, noun, model):
    created = site.client.post(url, json={field: 'Rework'}).json()
    response = site.client.delete(f"{url}/{created['id']}")
    assert response.status_code == 200 and response.json() == {'deleted': created['id']}
    assert site.stored(model, field) == []


@EACH_LIST
def test_only_an_admin_may_change_a_list(site, url, field, noun, model):
    created = site.client.post(url, json={field: 'Rework'}).json()
    del site.client.headers['Authorization']
    assert site.client.post(url, json={field: 'Wrong text'}).status_code == 401
    assert site.client.patch(f"{url}/{created['id']}", json={field: 'Wrong text'}).status_code == 401
    assert site.client.delete(f"{url}/{created['id']}").status_code == 401
    assert site.stored(model, field) == ['Rework']
    # Reading stays open on an install without stations, and needs a station
    # or admin token as soon as there is one (the rule for every catalogue).
    assert site.client.get(url).status_code == 200
    with Session(site.engine) as s:
        s.add(Station(username='plano1', display_name='Plano1', password_hash='x', session_version='1'))
        s.commit()
    assert site.client.get(url).status_code == 401
