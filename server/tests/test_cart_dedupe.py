"""POST /api/cart with ``dedupe: true`` never queues a label twice.

A double tap on Add used to queue the label twice, and both rows printed. With
dedupe the queued row already in this cart is returned instead; without it
nothing changes (a second tap is a second copy, as before).
"""
import threading

import pytest
from sqlalchemy import event
from sqlmodel import Session, SQLModel, create_engine, select

from app.api import cart
from app.models import CartItem, DataHall, Discipline, Label, Printer, Project, Template


@pytest.fixture
def cart_db(tmp_path):
    """Legs with a linked trunk discipline, on a file database in WAL mode so
    two sessions can race like two requests of the running server."""
    engine = create_engine(f"sqlite:///{tmp_path}/dedupe.db")

    @event.listens_for(engine, "connect")
    def pragmas(conn, _):
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA journal_mode=WAL")
    SQLModel.metadata.create_all(engine)
    with Session(engine) as s:
        printer, project = Printer(name="P", ip="192.0.2.1"), Project(name="Nscale")
        s.add_all([printer, project]); s.commit()
        template = Template(name="T", printer_id=printer.id, bytes_per_row=20, height=100)
        hall = DataHall(project_id=project.id, name="H")
        s.add_all([template, hall]); s.commit()
        trunks = Discipline(data_hall_id=hall.id, name="LS-Trunk", template_id=template.id)
        s.add(trunks); s.commit()
        legs = Discipline(data_hall_id=hall.id, name="LS", template_id=template.id, trunk_discipline_id=trunks.id)
        s.add(legs); s.commit()
        s.add_all([Label(discipline_id=trunks.id, left_text="TRUNK 1", trunk_no="1"),
                   Label(discipline_id=trunks.id, left_text="TRUNK 2", trunk_no="2")])
        for trunk in (1, 2):
            for leg in (1, 2, 3):
                s.add(Label(discipline_id=legs.id, left_text=f"LEG {trunk}.{leg}", trunk_no=str(trunk), leg_no=str(leg)))
        s.add(Label(discipline_id=legs.id, left_text="OLD LEG", trunk_no=None))
        s.commit()
        yield s, engine
    engine.dispose()


def label_id(s, text):
    return s.exec(select(Label.id).where(Label.left_text == text)).one()


def add(s, text, sid="tablet", **body):
    return cart.add_to_cart(cart.AddRequest(sid=sid, label_id=label_id(s, text), **body), s)


def rows(s, sid="tablet"):
    s.expire_all()
    return [(r.left_text, r.status) for r in
            s.exec(select(CartItem).where(CartItem.session_id == sid).order_by(CartItem.id)).all()]


def test_dedupe_defaults_to_false():
    assert cart.AddRequest(sid="x", label_id=1).dedupe is False


def test_dedupe_returns_the_queued_row_instead_of_queuing_another(cart_db):
    s, _ = cart_db
    first = add(s, "LEG 1.1", dedupe=True)
    again = add(s, "LEG 1.1", dedupe=True)
    assert again == first
    assert rows(s) == [("LEG 1.1", "queued")]


def test_dedupe_also_finds_a_row_queued_without_it(cart_db):
    s, _ = cart_db
    first = add(s, "LEG 1.1")
    assert add(s, "LEG 1.1", dedupe=True).id == first.id
    assert rows(s) == [("LEG 1.1", "queued")]


def test_without_dedupe_a_second_add_is_a_second_copy(cart_db):
    s, _ = cart_db
    ids = {add(s, "LEG 1.1").id, add(s, "LEG 1.1").id, add(s, "LEG 1.1", dedupe=False).id}
    assert len(ids) == 3
    assert rows(s) == [("LEG 1.1", "queued")] * 3


@pytest.mark.parametrize("status", ["uncertain", "printing"])
def test_only_a_queued_row_counts_as_already_added(cart_db, status):
    # An uncertain row waits for a physical check and a printing row is being
    # sent; adding the label again is a deliberate new copy for the next press.
    s, _ = cart_db
    first = add(s, "LEG 1.1")
    row = s.get(CartItem, first.id)
    row.status = status
    s.add(row); s.commit()
    again = add(s, "LEG 1.1", dedupe=True)
    assert again.id != first.id and again.status == "queued"
    assert rows(s) == [("LEG 1.1", status), ("LEG 1.1", "queued")]


def test_dedupe_looks_only_at_this_cart(cart_db):
    s, _ = cart_db
    theirs = add(s, "LEG 1.1", sid="other-tablet", dedupe=True)
    mine = add(s, "LEG 1.1", dedupe=True)
    assert mine.id != theirs.id
    assert rows(s) == [("LEG 1.1", "queued")]
    assert rows(s, "other-tablet") == [("LEG 1.1", "queued")]


def test_dedupe_with_trunk_returns_the_leg_and_still_queues_a_missing_trunk(cart_db):
    s, _ = cart_db
    leg = add(s, "LEG 1.1", dedupe=True)
    again = add(s, "LEG 1.1", trunk="with", dedupe=True)
    assert again.id == leg.id
    assert rows(s) == [("LEG 1.1", "queued"), ("TRUNK 1", "queued")]
    # Trunk rules are unchanged: a trunk already in the cart is not queued again.
    add(s, "LEG 1.2", trunk="only", dedupe=True)
    assert rows(s) == [("LEG 1.1", "queued"), ("TRUNK 1", "queued")]


def test_dedupe_keeps_the_trunk_refusals(cart_db):
    s, _ = cart_db
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as refused:
        add(s, "OLD LEG", trunk="with", dedupe=True)
    assert refused.value.status_code == 409 and "no trunk number" in refused.value.detail
    with pytest.raises(HTTPException) as missing:
        cart.add_to_cart(cart.AddRequest(sid="tablet", label_id=99999, dedupe=True), s)
    assert missing.value.status_code == 404 and missing.value.detail == "Label not found"
    assert rows(s) == []


def test_two_taps_racing_with_dedupe_queue_one_row(cart_db):
    """The second request looks for the row while the first is between its
    own lookup and its insert. The lookup and the insert must be one step."""
    s, engine = cart_db
    target = label_id(s, "LEG 1.1")
    first_looked, second_looked = threading.Event(), threading.Event()
    roles = threading.local()

    def is_dedupe_lookup(statement):
        sql = " ".join(statement.split()).upper()
        return sql.startswith("SELECT") and "FROM CARTITEM" in sql and "CARTITEM.LABEL_ID" in sql

    @event.listens_for(engine, "after_cursor_execute")
    def pause_first(conn, cursor, statement, params, context, executemany):
        if not is_dedupe_lookup(statement):
            return
        if getattr(roles, "name", None) == "first":
            first_looked.set()
            second_looked.wait(1.0)  # without a lock the second tap gets through here
        elif getattr(roles, "name", None) == "second":
            second_looked.set()

    results, errors = {}, []

    def tap(name):
        roles.name = name
        try:
            with Session(engine) as session:
                results[name] = cart.add_to_cart(
                    cart.AddRequest(sid="tablet", label_id=target, dedupe=True), session).id
        except Exception as exc:  # pragma: no cover - reported below
            errors.append(exc)

    first = threading.Thread(target=tap, args=("first",))
    first.start()
    assert first_looked.wait(5)
    second = threading.Thread(target=tap, args=("second",))
    second.start()
    first.join(10); second.join(10)
    event.remove(engine, "after_cursor_execute", pause_first)

    assert errors == []
    assert rows(s) == [("LEG 1.1", "queued")]
    assert results["first"] == results["second"]
