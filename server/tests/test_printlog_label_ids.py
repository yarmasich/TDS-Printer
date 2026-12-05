"""Each print remembers which catalogue label it was, and a station can read
back its own recent prints (GET /api/cart/recent) on every tablet.

PrintLog gains nullable ``label_id`` and ``discipline_id`` (one Alembic
revision, indexes on ``label_id`` and ``(station_id, ts)``), written by the
cart and the direct print route.
"""
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from sqlalchemy import event, inspect
from sqlmodel import SQLModel, create_engine, select

from app.api import cart
from app.api import print as direct
from app.models import CartItem, Label, PrintLog, Station
from app.printer import PrintError
from test_cart_jobs import db  # noqa: F401  (fixture)
from test_station_projects import other, station  # noqa: F401  (fixture)
from test_stations import admin, client, login  # noqa: F401  (fixture)

BEFORE = "b7d3e5a9c214"  # the head before this change


def logs(s):
    s.expire_all()
    return s.exec(select(PrintLog).order_by(PrintLog.id)).all()


# --- the migration ---


def printlog_schema(engine):
    found = inspect(engine)
    columns = {c["name"]: c["nullable"] for c in found.get_columns("printlog")}
    indexes = {i["name"]: i["column_names"] for i in found.get_indexes("printlog")}
    return columns, indexes


def test_migration_adds_nullable_ids_and_indexes_and_downgrades(monkeypatch, tmp_path):
    from alembic import command
    from test_scoped_routing_migration import migrate_engine
    engine, cfg = migrate_engine(monkeypatch, tmp_path)
    command.upgrade(cfg, BEFORE)
    with engine.begin() as c:
        c.exec_driver_sql("INSERT INTO printlog(id,ts,template_name,printer_ip,operator,reason,left_text,right_text,"
                          "status,error,station_id) VALUES (1,'2026-12-01 10:00:00','T','','','','CBL#7.12','','ok','',3)")
    command.upgrade(cfg, "head")
    columns, indexes = printlog_schema(engine)
    assert columns["label_id"] is True and columns["discipline_id"] is True
    assert indexes["ix_printlog_label_id"] == ["label_id"]
    assert indexes["ix_printlog_station_ts"] == ["station_id", "ts"]
    assert indexes["ix_printlog_ts"] == ["ts"]
    with engine.begin() as c:
        # The old row keeps everything and simply has no label.
        assert c.exec_driver_sql("SELECT left_text, station_id, label_id, discipline_id FROM printlog").one() == (
            "CBL#7.12", 3, None, None)
        c.exec_driver_sql("UPDATE printlog SET label_id = 5, discipline_id = 2")
    command.downgrade(cfg, BEFORE)
    columns, indexes = printlog_schema(engine)
    assert "label_id" not in columns and "discipline_id" not in columns
    assert set(indexes) == {"ix_printlog_ts"}
    with engine.connect() as c:
        assert c.exec_driver_sql("SELECT count(*), max(left_text) FROM printlog").one() == (1, "CBL#7.12")
    command.upgrade(cfg, "head")  # and up again
    assert set(printlog_schema(engine)[1]) == {"ix_printlog_ts", "ix_printlog_label_id", "ix_printlog_station_ts"}
    engine.dispose()


def test_migration_is_a_no_op_on_a_database_the_models_created(monkeypatch, tmp_path):
    from alembic import command
    from test_scoped_routing_migration import migrate_engine
    engine, cfg = migrate_engine(monkeypatch, tmp_path)
    SQLModel.metadata.create_all(engine)
    created = printlog_schema(engine)
    command.stamp(cfg, BEFORE)
    command.upgrade(cfg, "head")
    assert printlog_schema(engine) == created
    engine.dispose()


def test_the_models_and_the_migration_describe_the_same_table(monkeypatch, tmp_path):
    from alembic import command
    from test_scoped_routing_migration import migrate_engine
    engine, cfg = migrate_engine(monkeypatch, tmp_path)
    command.upgrade(cfg, "head")
    migrated = printlog_schema(engine)
    engine.dispose()
    fresh = create_engine(f"sqlite:///{tmp_path}/fresh.db")
    SQLModel.metadata.create_all(fresh)
    created = printlog_schema(fresh)
    fresh.dispose()
    assert migrated[1] == created[1]
    assert {k: migrated[0][k] for k in ("label_id", "discipline_id")} == {
        k: created[0][k] for k in ("label_id", "discipline_id")}


# --- where print logs are written ---


def test_cart_print_records_label_and_discipline(db):
    s, _ = db
    with patch.object(cart, "render_and_send"):
        result = cart.print_all(cart.PrintAllRequest(sid="sid"), s)
    assert result.ok == 2
    assert [(row.label_id, row.discipline_id, row.status) for row in logs(s)] == [(1, 1, "ok"), (2, 1, "ok")]


def test_cart_print_records_them_on_refused_and_uncertain_rows(db):
    s, _ = db
    with patch.object(cart, "render_and_send", side_effect=[PrintError("offline"),
                                                            PrintError("half sent", uncertain=True)]):
        cart.print_all(cart.PrintAllRequest(sid="sid"), s)
    assert [(row.label_id, row.discipline_id, row.status) for row in logs(s)] == [
        (1, 1, "error"), (2, 1, "uncertain")]


def test_a_row_whose_label_is_gone_records_none(db):
    s, _ = db
    orphan = s.exec(select(CartItem).where(CartItem.label_id == 2)).one()
    orphan.label_id = None
    s.add(orphan); s.commit()
    with patch.object(cart, "render_and_send"):
        cart.print_all(cart.PrintAllRequest(sid="sid"), s)
    assert [(row.label_id, row.discipline_id) for row in logs(s)] == [(1, 1), (None, None)]


def test_direct_print_records_label_and_discipline(db):
    s, _ = db
    with patch.object(direct, "render_and_send"):
        sent = direct.submit_print(direct.PrintRequest(label_id=2), s)
    assert set(sent) == {"ok", "log_id"}  # the print result keeps its shape
    with patch.object(direct, "render_and_send", side_effect=PrintError("offline")):
        with pytest.raises(Exception):
            direct.submit_print(direct.PrintRequest(label_id=1), s)
    assert [(row.label_id, row.discipline_id, row.status) for row in logs(s)] == [(2, 1, "ok"), (1, 1, "error")]


def test_template_prints_have_no_label(db, monkeypatch):
    s, _ = db
    from fastapi.security import HTTPAuthorizationCredentials
    from app.auth_admin import create_admin_token
    monkeypatch.setenv("ADMIN_USERNAME", "admin")
    monkeypatch.setenv("ADMIN_PASSWORD", "admin-password")
    monkeypatch.setenv("ADMIN_JWT_SECRET", "test-secret-with-enough-entropy-123456789")
    token = HTTPAuthorizationCredentials(scheme="Bearer", credentials=create_admin_token("admin"))
    with patch.object(direct, "render_and_send"):
        direct.submit_print(direct.PrintRequest(template_id=1, left_text="X"), s, token)
    assert [(row.label_id, row.discipline_id) for row in logs(s)] == [(None, None)]


# --- GET /api/cart/recent ---


def print_cart(client, headers, label_ids, sid="tab"):
    for label_id in label_ids:
        assert client.post("/api/cart", headers=headers, json={"sid": sid, "label_id": label_id}).status_code == 200
    with patch.object(cart, "render_and_send"):
        response = client.post("/api/cart/print", headers=headers, json={"sid": sid})
    assert response.status_code == 200 and response.json()["ok"] == len(label_ids), response.text


def recent(client, headers, **params):
    return client.get("/api/cart/recent", headers=headers, params=params)


def test_recent_is_this_stations_prints_newest_first(client, db):
    plano, dallas = station(client, "plano"), station(client, "dallas")
    mine, theirs = login(client, "plano"), login(client, "dallas")
    print_cart(client, mine, [1, 2])
    print_cart(client, theirs, [1])
    rows = recent(client, mine).json()
    assert [row["label_id"] for row in rows] == [2, 1]
    assert rows[0] == {
        "id": rows[0]["id"], "ts": rows[0]["ts"], "status": "ok", "label_id": 2, "discipline_id": 1,
        "discipline_name": "D", "trunk_no": None, "leg_no": None, "left_text": "CBL#1.1", "right_text": "",
        "template_name": "T", "printer_name": "P", "project_name": "P", "operator": "", "reason": "", "error": "",
    }
    assert rows[0]["ts"].endswith("+00:00")
    assert datetime.fromisoformat(rows[0]["ts"]) > datetime.now(timezone.utc) - timedelta(minutes=5)
    assert [row["label_id"] for row in recent(client, theirs).json()] == [1]
    assert plano["id"] != dallas["id"]


def test_recent_shows_failures_and_who_printed(client, db):
    station(client, "plano")
    headers = login(client, "plano")
    client.post("/api/cart", headers=headers, json={"sid": "tab", "label_id": 1})
    with patch.object(cart, "render_and_send", side_effect=PrintError("connect failed")):
        client.post("/api/cart/print", headers=headers, json={"sid": "tab", "operator": "Ann", "reason": "fix"})
    [row] = recent(client, headers).json()
    assert (row["status"], row["error"], row["operator"], row["reason"]) == ("error", "connect failed", "Ann", "fix")


def test_recent_limit(client, db):
    s = db[0]
    created = station(client, "plano")
    headers = login(client, "plano")
    start = datetime(2026, 12, 1, 8, 0, tzinfo=timezone.utc)
    s.add_all([PrintLog(station_id=created["id"], station_name="Plano", ts=start + timedelta(minutes=i),
                        left_text=f"CBL#{i}", label_id=None) for i in range(35)])
    s.commit()
    assert [row["left_text"] for row in recent(client, headers).json()] == [f"CBL#{i}" for i in range(34, 4, -1)]
    assert [row["left_text"] for row in recent(client, headers, limit=3).json()] == ["CBL#34", "CBL#33", "CBL#32"]
    assert len(recent(client, headers, limit=200).json()) == 35
    for bad in (0, 201, "x"):
        assert recent(client, headers, limit=bad).status_code == 422


def test_a_label_is_offered_again_only_while_it_reads_as_printed(client, db):
    s = db[0]
    station(client, "plano")
    headers = login(client, "plano")
    print_cart(client, headers, [1, 2])
    edited = s.get(Label, 1)
    edited.left_text = "CBL#9.9"  # re-imported with other text, or the id now names another cable
    s.add(edited)
    for queued in s.exec(select(CartItem).where(CartItem.label_id == 2)).all():
        s.delete(queued)  # the fixture's own cart still holds it
    s.flush()
    s.delete(s.get(Label, 2))
    s.commit()
    rows = recent(client, headers).json()
    assert [(row["label_id"], row["discipline_id"], row["left_text"]) for row in rows] == [
        (None, 1, "CBL#1.1"), (None, 1, "CBL#1.0")]


def test_rows_from_before_the_columns_are_listed_without_a_label(client, db):
    s = db[0]
    created = station(client, "plano")
    headers = login(client, "plano")
    s.add(PrintLog(station_id=created["id"], left_text="CBL#1.0", status="ok"))
    s.commit()
    [row] = recent(client, headers).json()
    assert (row["label_id"], row["discipline_id"], row["discipline_name"], row["left_text"]) == (
        None, None, None, "CBL#1.0")


def test_recent_hides_projects_the_station_no_longer_has(client, db, other):
    s = db[0]
    created = station(client, "limited", [1])
    headers = login(client, "limited")
    s.add_all([PrintLog(station_id=created["id"], project_id=1, project_name="P", left_text="mine"),
               PrintLog(station_id=created["id"], project_id=other[0], project_name="Other", left_text="theirs"),
               PrintLog(station_id=created["id"], project_id=None, left_text="no project")])
    s.commit()
    assert [row["left_text"] for row in recent(client, headers).json()] == ["mine"]


def test_recent_needs_a_station(client, db):
    station(client, "plano")
    assert recent(client, {}).status_code == 401
    refused = recent(client, admin())
    assert (refused.status_code, refused.json()) == (401, {"detail": "Station login required"})


def test_an_install_without_stations_has_no_station_history(db):
    s, _ = db
    with patch.object(cart, "render_and_send"):
        cart.print_all(cart.PrintAllRequest(sid="sid"), s)
    assert cart.recent_prints(30, s) == []


def test_recent_reads_the_station_index(client, db):
    s, engine = db
    created = station(client, "plano")
    headers = login(client, "plano")
    s.add_all([PrintLog(station_id=created["id"] + (i % 3), left_text=f"CBL#{i}") for i in range(50)])
    s.commit()
    seen = []

    @event.listens_for(engine, "before_cursor_execute")
    def capture(conn, cursor, statement, params, context, executemany):
        if "FROM printlog" in statement:
            seen.append((statement, params))
    assert recent(client, headers).status_code == 200
    event.remove(engine, "before_cursor_execute", capture)
    [(statement, params)] = seen
    with engine.connect() as c:
        plan = " ".join(row[-1] for row in c.exec_driver_sql("EXPLAIN QUERY PLAN " + statement, params).all())
    assert "ix_printlog_station_ts" in plan and "TEMP B-TREE" not in plan, plan
