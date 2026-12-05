"""Print history can be narrowed to one result: the tiles of Admin → Print
history are filters. The buckets are the ones the summary already counts
(sent = ok, errors = error, uncertain = uncertain + sending) plus denied, and
leaving the parameter out changes nothing."""
from datetime import datetime, timezone

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlmodel import SQLModel, Session, create_engine

from app.api import history
from app.api.history import history_summary, list_history
from app.db import get_session
from app.models import PrintLog

DAY = datetime(2026, 12, 4, 12, tzinfo=timezone.utc)
EVERYTHING = dict(since=None, until=None, project_id=None, operator=None)
BUCKETS = {
    'sent': {'ok'},
    'errors': {'error'},
    'uncertain': {'uncertain', 'sending'},
    'denied': {'denied'},
}


def rows():
    """Nine attempts: 3 sent, 2 failed, 2 with an unknown outcome, 2 refused."""
    return [
        PrintLog(ts=DAY, operator='Alex', status='ok', project_id=1, station_id=10),
        PrintLog(ts=DAY, operator='Alex', status='ok', project_id=1, station_id=10),
        PrintLog(ts=DAY, operator='Sam', status='ok', project_id=2, station_id=20),
        PrintLog(ts=DAY, operator='Alex', status='error', project_id=1, station_id=10, error='cover open'),
        PrintLog(ts=DAY, operator='Sam', status='error', project_id=2, station_id=20, error='offline'),
        PrintLog(ts=DAY, operator='Alex', status='uncertain', project_id=1, station_id=10),
        PrintLog(ts=DAY, operator='Sam', status='sending', project_id=2, station_id=20),
        PrintLog(ts=DAY, operator='api:FloorHub', operator_source='api', status='denied', error='binding_not_found'),
        PrintLog(ts=DAY, operator='api:FloorHub', operator_source='api', status='denied', error='request_denied'),
    ]


@pytest.fixture
def session():
    engine = create_engine('sqlite://')
    SQLModel.metadata.create_all(engine)
    with Session(engine) as s:
        s.add_all(rows())
        s.commit()
        yield s


@pytest.mark.parametrize('status,expected', BUCKETS.items())
def test_entries_are_limited_to_the_statuses_of_the_bucket(session, status, expected):
    entries = list_history(limit=100, session=session, status=status, **EVERYTHING)
    assert {entry.status for entry in entries} == expected
    assert len(entries) == (3 if status == 'sent' else 2)


@pytest.mark.parametrize('status,totals', [
    ('sent', dict(attempts=3, sent=3, errors=0, uncertain=0)),
    ('errors', dict(attempts=2, sent=0, errors=2, uncertain=0)),
    ('uncertain', dict(attempts=2, sent=0, errors=0, uncertain=2)),
    ('denied', dict(attempts=2, sent=0, errors=0, uncertain=0)),
])
def test_summary_counts_only_the_bucket(session, status, totals):
    summary = history_summary(session=session, status=status, **EVERYTHING)
    assert summary['totals'] == totals
    assert sum(row['attempts'] for row in summary['operators']) == totals['attempts']


def test_summary_lists_only_operators_with_attempts_in_the_bucket(session):
    refused = history_summary(session=session, status='denied', **EVERYTHING)['operators']
    assert [row['operator'] for row in refused] == ['api:FloorHub']
    unknown = history_summary(session=session, status='uncertain', **EVERYTHING)['operators']
    assert {row['operator']: row['uncertain'] for row in unknown} == {'Alex': 1, 'Sam': 1}


def test_without_status_nothing_changes(session):
    summary = history_summary(session=session, **EVERYTHING)
    # The same four keys as before; a refused request is an attempt and nothing else.
    assert summary['totals'] == dict(attempts=9, sent=3, errors=2, uncertain=2)
    assert len(list_history(limit=100, session=session, **EVERYTHING)) == 9
    assert history_summary(session=session, status=None, **EVERYTHING) == summary


def test_status_combines_with_the_other_filters(session):
    filters = dict(since=None, until=None, project_id=1, operator='Alex', station_id=10, session=session)
    assert [entry.error for entry in list_history(limit=100, status='errors', **filters)] == ['cover open']
    assert history_summary(status='errors', **filters)['totals'] == dict(attempts=1, sent=0, errors=1, uncertain=0)
    after = dict(filters, since=datetime(2026, 12, 5, tzinfo=timezone.utc))
    assert list_history(limit=100, status='errors', **after) == []
    assert history_summary(status='errors', **after)['totals']['attempts'] == 0


@pytest.mark.parametrize('status', ['error', 'ok', 'SENT', 'failed', ''])
def test_an_unknown_status_is_refused_not_ignored(session, status):
    for call in (lambda: list_history(limit=100, session=session, status=status, **EVERYTHING),
                 lambda: history_summary(session=session, status=status, **EVERYTHING)):
        with pytest.raises(HTTPException) as refused:
            call()
        assert refused.value.status_code == 400
        assert 'sent, errors, uncertain, denied' in refused.value.detail


def test_reversed_period_is_still_reported_first():
    with pytest.raises(HTTPException) as refused:
        history_summary(since=datetime(2026, 10, 26), until=datetime(2026, 10, 25), project_id=None,
                        operator=None, session=None, status='nonsense')
    assert refused.value.detail == 'Start time must not be after end time'


def test_status_is_a_query_parameter_of_both_endpoints(tmp_path):
    # TestClient serves on another thread, so the database cannot be in memory.
    engine = create_engine(f'sqlite:///{tmp_path}/history.db', connect_args={'check_same_thread': False})
    SQLModel.metadata.create_all(engine)
    with Session(engine) as s:
        s.add_all(rows())
        s.commit()
    app = FastAPI()
    app.include_router(history.router)

    def sessions():
        with Session(engine) as s:
            yield s
    app.dependency_overrides[get_session] = sessions
    with TestClient(app) as client:
        entries = client.get('/api/history', params={'status': 'uncertain', 'limit': 50})
        assert entries.status_code == 200
        assert sorted(entry['status'] for entry in entries.json()) == ['sending', 'uncertain']
        assert len(client.get('/api/history', params={'limit': 50}).json()) == 9

        summary = client.get('/api/history/summary', params={'status': 'denied'})
        assert summary.status_code == 200
        assert summary.json()['totals'] == dict(attempts=2, sent=0, errors=0, uncertain=0)
        assert client.get('/api/history/summary').json()['totals'] == dict(attempts=9, sent=3, errors=2, uncertain=2)

        for path in ('/api/history', '/api/history/summary'):
            refused = client.get(path, params={'status': 'error'})
            assert refused.status_code == 400
            assert 'sent, errors, uncertain, denied' in refused.json()['detail']
    engine.dispose()


# ── one entry by its number ─────────────────────────────────────────────────
# Other screens quote "History #514"; the admin opens that entry whatever the
# list's filters are, so it has to be fetched on its own.

def test_one_entry_is_returned_by_its_id(session):
    from app.api.history import history_entry
    newest = list_history(limit=1, session=session, **EVERYTHING)[0]
    entry = history_entry(newest.id, session=session)
    assert entry.id == newest.id
    assert entry.status == newest.status


def test_a_missing_entry_is_a_404(session):
    from app.api.history import history_entry
    with pytest.raises(HTTPException) as missing:
        history_entry(999_999, session=session)
    assert missing.value.status_code == 404


def test_the_entry_route_does_not_shadow_the_summary(tmp_path):
    engine = create_engine(f'sqlite:///{tmp_path}/history.db', connect_args={'check_same_thread': False})
    SQLModel.metadata.create_all(engine)
    with Session(engine) as s:
        s.add(PrintLog(id=514, ts=DAY, status='error', error='Check printer before retrying', left_text='A - B'))
        s.commit()
    app = FastAPI()
    app.include_router(history.router)

    def sessions():
        with Session(engine) as s:
            yield s
    app.dependency_overrides[get_session] = sessions
    with TestClient(app) as client:
        one = client.get('/api/history/514')
        assert one.status_code == 200
        assert (one.json()['id'], one.json()['status'], one.json()['left_text']) == (514, 'error', 'A - B')
        assert client.get('/api/history/515').status_code == 404
        assert client.get('/api/history/summary').json()['totals']['attempts'] == 1
        assert len(client.get('/api/history').json()) == 1
        # Not a number: a validation error, never a lookup.
        assert client.get('/api/history/latest').status_code == 422
    engine.dispose()
