"""Number, range and list searches run in one pass and within a time budget.

"1-200" in a discipline of 36,864 labels took 50 s: one regex per expanded
number over every prefiltered row, in the process that also prints. A search
now reads each candidate row once, finds every cable number in it with one
pattern, answers the Trunk# / Leg # columns with a lookup, and builds full rows
only for the page it returns. The answer must not change: every test here
compares the new search with the old code path, copied below unchanged.
"""
import random
from itertools import product

import pytest
from fastapi import HTTPException
from sqlalchemy import event, or_
from sqlmodel import Session, SQLModel, create_engine, select

from app.api import labels
from app.api.labels import SearchResponse, _hit, structured_prefilter
from app.models import DataHall, Discipline, Label, Project, Station, StationProject
from app.search import (
    MAX_PREFILTER_TERMS,
    cable_numbers,
    cable_query_pattern,
    like_prefilter,
    parse_batch_query,
    structured_hit,
    trunk_leg_key,
    validate_query,
)
from app.station_scope import project_scope
from test_search_batch import LABEL_SHAPES, PREFILTER_QUERIES


def old_search(q, project_id=None, data_hall_id=None, discipline_id=None, limit=500, offset=0,
               session=None, station=None):
    """``labels.search`` before this change, line for line."""
    try:
        queries = parse_batch_query(q)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc

    patterns = [(single, cable_query_pattern(single))
                for ok, single in map(validate_query, queries) if ok]
    if not patterns:
        return SearchResponse(query=q, expanded=queries, hits=[], total=0, offset=offset)

    stmt = select(Label, Discipline, DataHall, Project).join(
        Discipline, Label.discipline_id == Discipline.id
    ).join(
        DataHall, Discipline.data_hall_id == DataHall.id
    ).join(
        Project, DataHall.project_id == Project.id
    )
    if discipline_id is not None:
        chosen = session.get(Discipline, discipline_id)
        linked = [chosen.trunk_discipline_id] if chosen and chosen.trunk_discipline_id else []
        stmt = stmt.where(Discipline.id.in_([discipline_id, *linked]))
    if data_hall_id is not None:
        stmt = stmt.where(DataHall.id == data_hall_id)
    if project_id is not None:
        stmt = stmt.where(Project.id == project_id)
    if (scope := project_scope(session, station)) is not None:
        stmt = stmt.where(Project.id.in_(scope))

    terms = list(dict.fromkeys(like_prefilter(single) for single, _ in patterns))
    keys = [trunk_leg_key(single) for single, _ in patterns]
    if len(terms) <= MAX_PREFILTER_TERMS:
        stmt = stmt.where(or_(*(
            column.ilike(term, escape="\\")
            for term in terms for column in (Label.left_text, Label.right_text)
        ), *structured_prefilter(keys)))

    candidates = session.exec(stmt.order_by(Label.id)).all()

    matches: dict[int, dict] = {}

    for (_, pat), key in zip(patterns, keys):
        for label, disc, hall, proj in candidates:
            existing = matches.get(label.id)
            ml = existing["matched_left"] if existing else False
            mr = existing["matched_right"] if existing else False

            if not ml and label.left_text and pat.search(label.left_text):
                ml = True
            if not mr and label.right_text and pat.search(label.right_text):
                mr = True
            if not (ml and mr) and structured_hit(key, label.trunk_no, label.leg_no):
                ml = mr = True

            if not (ml or mr):
                continue
            if existing:
                existing["matched_left"] = ml
                existing["matched_right"] = mr
            else:
                matches[label.id] = {
                    "label": label, "disc": disc, "hall": hall, "proj": proj,
                    "matched_left": ml, "matched_right": mr,
                }

    total = len(matches)
    hits = [_hit(**m) for m in list(matches.values())[offset:offset + limit]]
    return SearchResponse(query=q, expanded=queries, hits=hits, total=total,
                          truncated=offset + len(hits) < total, offset=offset)


@pytest.fixture(scope="module")
def catalogue():
    """Label shapes from the dev data: legs found by their columns, trunks with
    and without a Trunk#, plain files found by text, and a second project
    whose numbers repeat the first's."""
    engine = create_engine("sqlite://")
    SQLModel.metadata.create_all(engine)
    rng = random.Random(7)
    with Session(engine) as s:
        nscale, other = Project(name="Nscale"), Project(name="Other")
        s.add_all([nscale, other]); s.commit()
        hall, hall2, far = (DataHall(name="8k&16k", project_id=nscale.id), DataHall(name="DH2", project_id=nscale.id),
                            DataHall(name="Far", project_id=other.id))
        s.add_all([hall, hall2, far]); s.commit()
        trunks = Discipline(name="16K-EW-LS-Trunk", data_hall_id=hall.id)
        s.add(trunks); s.commit()
        legs = Discipline(name="16K-EW-LS", data_hall_id=hall.id, trunk_discipline_id=trunks.id)
        plain = Discipline(name="8K-IBLFSP", data_hall_id=hall2.id)
        far_away = Discipline(name="AS-T1", data_hall_id=far.id)
        s.add_all([legs, plain, far_away]); s.commit()
        rows = []
        for t in range(1, 16):
            # A trunk numbered in its text; every third one also has the column.
            rows.append(Label(discipline_id=trunks.id, trunk_no=str(t) if t % 3 == 0 else None,
                              left_text=f"EH1A-R08 - CNR-N1-R{t:02d}\nSU1 | 16K-EW-LS | CBL# | {t} | 361ft",
                              right_text=f"CNR-N1-R{t:02d} - EH1A-R08\nSU1 | 16K-EW-LS | CBL# | {t} | 361ft"))
            for leg in range(1, 13):
                numbered = f"CBL# | {t}.{leg} | 361ft" if (t + leg) % 4 else ""  # the newest legs carry no number
                rows.append(Label(discipline_id=legs.id, trunk_no=str(t), leg_no=str(leg),
                                  left_text=f"EH1A-R08 | U.12 | swp{t}s{leg}\nCNR-N1-R01 | U.14\nSU1 | 16K-EW-LS | {numbered}",
                                  right_text=f"CNR-N1-R01 | U.14 | swp{t}s{leg}\nSU1 | 16K-EW-LS | {numbered}"))
        rows.append(Label(discipline_id=trunks.id, left_text="A-Trunk", right_text="Z-Trunk"))
        for text in LABEL_SHAPES + [
            "LU#1 | SU#01 | CBL#8 | 300ft", "LU#1 | SU#01 | CBL# | 8.1 | 300ft", "LU #8 | SU #8 | CBL#80.1",
            "MPO #3 | CAT6#4 | LC #5 | 1.1", "| # 7 | x", "#007 | CBL#7", "CBL#12.5x | CBL#12 |", "#5|#6|#|7",
            "CBL#１ | ２", "CBL#1.1-B | CBL#1.10", "CBL #\t|\t9.9 | 1 - 3", "", "CBL#200 | CBL#201.1",
        ]:
            rows.append(Label(discipline_id=plain.id, left_text=text, right_text=text[::-1]))
            rows.append(Label(discipline_id=plain.id, left_text="", right_text=text))
        for i in range(60):  # numbers in every field, in random order
            a, b = rng.randint(1, 250), rng.randint(1, 15)
            rows.append(Label(discipline_id=rng.choice([plain.id, far_away.id]),
                              trunk_no=str(b) if i % 5 == 0 else None, leg_no=str(a) if i % 10 == 0 else None,
                              left_text=f"LU#{a} | CBL#{a}.{b} | SU#{b}", right_text=f"CBL#{b} | #{a}"))
        rng.shuffle(rows)
        s.add_all(rows); s.commit()
        limited = Station(username="zz-limited", display_name="Limited", password_hash="x", session_version="v")
        s.add(limited); s.commit()
        s.add(StationProject(station_id=limited.id, project_id=nscale.id)); s.commit()
        yield s, dict(legs=legs.id, trunks=trunks.id, plain=plain.id, far=far_away.id, nscale=nscale.id,
                      other=other.id, hall=hall.id, hall2=hall2.id, station=limited)
    engine.dispose()


QUERIES = PREFILTER_QUERIES + [
    "1", "7", "12", "007", "7.12", "1.10", "1.*", "3.", "7.1-12", "1-12", "1-200", "1-300", "2.1-12,3.1-4",
    "12,1,7", "7,7", "007,8", "3-1", "0-5", "1.1,1.12,2.3", "20.18,20.17", "200,201.1", "１,２", "6,5,4",
    "LS", "swp1s1", "16K", "a", "", " ",
]  # "1-300" is over MAX_PREFILTER_TERMS: the branch without the SQL prefilter


def scopes(ids):
    return [dict(), dict(discipline_id=ids["legs"]), dict(discipline_id=ids["trunks"]),
            dict(discipline_id=ids["plain"]), dict(project_id=ids["nscale"]), dict(data_hall_id=ids["hall2"]),
            dict(project_id=ids["other"]), dict(station=ids["station"])]


@pytest.mark.parametrize("query", QUERIES)
def test_the_same_hits_in_the_same_order_as_before(catalogue, query):
    s, ids = catalogue
    for where in scopes(ids):
        assert labels.search(q=query, limit=500, offset=0, session=s, **where) == old_search(
            query, limit=500, offset=0, session=s, **where), (query, where)


@pytest.mark.parametrize("query, limit, offset", list(product(["1-40", "1.*", "LS", "12,1,7", "1"],
                                                              [1, 3, 5000], [0, 2, 40])))
def test_pages_are_cut_from_the_same_order(catalogue, query, limit, offset):
    s, ids = catalogue
    for where in (dict(), dict(discipline_id=ids["legs"])):
        assert labels.search(q=query, limit=limit, offset=offset, session=s, **where) == old_search(
            query, limit=limit, offset=offset, session=s, **where)


def test_too_many_numbers_is_still_refused(catalogue):
    s, _ = catalogue
    with pytest.raises(HTTPException) as refused:
        labels.search(q="1-5001", limit=500, offset=0, session=s)
    assert (refused.value.status_code, refused.value.detail) == (400, "Too many queries (max 5000)")


def test_cable_numbers_agree_with_one_pattern_per_number():
    """``n in cable_numbers(text)`` exactly when ``cable_query_pattern(n)``
    finds ``text``, for every exact number: the base of the one-pass search."""
    rng = random.Random(2026)
    pieces = ["CBL", "CAT6", "LC", "MPO", "LU", "SU", "#", "# ", " #", "|", " | ", "\n", "\t", " ", "1", "2", "7",
              "12", "007", ".", "-", "_", "A", "x", "ſ", "１", ".1", "7.12", "-B", "8A"]
    texts = LABEL_SHAPES + ["".join(rng.choice(pieces) for _ in range(rng.randint(1, 14))) for _ in range(4000)]
    numbers = ["1", "2", "7", "12", "007", "1.1", "7.12", "12.1", "2.7", "1.12", "１", "0"]
    for text in texts:
        found = cable_numbers(text)
        for n in numbers:
            assert (n in found) == bool(cable_query_pattern(n).search(text)), (n, text)


# --- one pass, not one pass per number ---


def test_a_range_reads_each_row_once(catalogue, monkeypatch):
    s, ids = catalogue
    compiled, scanned = [], []
    monkeypatch.setattr(labels, "cable_query_pattern", lambda q: compiled.append(q) or cable_query_pattern(q))
    monkeypatch.setattr(labels, "cable_numbers", lambda text: scanned.append(text) or cable_numbers(text))
    result = labels.search(q="1-200", discipline_id=ids["legs"], limit=500, offset=0, session=s)
    assert result.total > 0
    assert compiled == []  # no pattern per number
    candidates = len(s.exec(select(Label.id).where(Label.discipline_id.in_([ids["legs"], ids["trunks"]]))).all())
    assert len(scanned) <= 2 * candidates  # both sides of each row, once


def test_only_the_returned_page_is_built(catalogue):
    s, _ = catalogue
    built = []

    def count(target, context):
        built.append(target.id)
    event.listen(Label, "load", count)
    try:
        with Session(s.get_bind()) as fresh:  # nothing loaded yet
            result = labels.search(q="LS", limit=3, offset=0, session=fresh)
    finally:
        event.remove(Label, "load", count)
    assert result.total > 100 and len(result.hits) == 3
    assert sorted(built) == sorted(hit.label_id for hit in result.hits)


# --- the time budget ---


class Clock:
    """A clock that moves ``step`` seconds each time it is read."""

    def __init__(self, step=1.0):
        self.now, self.reads, self.step = 0.0, 0, step

    def __call__(self):
        self.reads += 1
        self.now += self.step
        return self.now


@pytest.mark.parametrize("query", ["1-200", "1.*", "LS"])
def test_a_search_over_its_budget_is_refused_with_a_way_out(catalogue, monkeypatch, query):
    s, _ = catalogue
    clock = Clock()
    monkeypatch.setattr(labels, "monotonic", clock)
    monkeypatch.setattr(labels, "SEARCH_BUDGET_S", 3.0)
    monkeypatch.setattr(labels, "BUDGET_CHECK_EVERY", 16)
    with pytest.raises(HTTPException) as refused:
        labels.search(q=query, limit=500, offset=0, session=s)
    assert refused.value.status_code == 400
    assert refused.value.detail == "This search is too broad: it took over 3 s. Choose a discipline or a shorter range."
    assert clock.reads >= 4  # checked while it scanned, not only before


def test_a_search_within_its_budget_answers_in_full(catalogue, monkeypatch):
    s, ids = catalogue
    clock = Clock(step=0.001)
    monkeypatch.setattr(labels, "monotonic", clock)
    monkeypatch.setattr(labels, "BUDGET_CHECK_EVERY", 16)
    for query in ("1-200", "1.*", "LS"):
        assert labels.search(q=query, limit=500, offset=0, session=s) == old_search(
            query, limit=500, offset=0, session=s)
    assert clock.reads > 3  # the clock was consulted, and nothing was cut short


def test_the_budget_is_generous():
    # A guard against a runaway search, far above the second or less a normal
    # one takes; the page shows "Still searching" long before it.
    assert 5 <= labels.SEARCH_BUDGET_S <= 30


def label_scans(engine, run):
    statements = []

    def capture(conn, cursor, statement, params, context, executemany):
        if statement.lstrip().upper().startswith("SELECT LABEL.ID, LABEL.LEFT_TEXT"):
            statements.append(statement.upper())
    event.listen(engine, "before_cursor_execute", capture)
    try:
        run()
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    return statements


def test_a_long_number_list_scans_its_scope_instead_of_hundreds_of_likes(catalogue):
    # 256 LIKE terms took 4.5 s on the dev copy ("1.1-256" over every project),
    # SQLite's own time that no budget check can interrupt; reading the whole
    # scope once takes 0.4 s. A short list keeps its selective prefilter.
    s, ids = catalogue
    short = label_scans(s.get_bind(), lambda: labels.search(q="1.1-4", limit=500, offset=0, session=s))
    long = label_scans(s.get_bind(), lambda: labels.search(q="1.1-64", limit=500, offset=0, session=s))
    assert [" LIKE " in sql for sql in short] == [True]
    assert [" LIKE " in sql for sql in long] == [False]
    assert labels.search(q="1.1-64", limit=500, offset=0, session=s) == old_search(
        "1.1-64", limit=500, offset=0, session=s)
    # Text and a single number keep the prefilter as before.
    for query in ("LS", "7", "1.*"):
        assert [" LIKE " in sql for sql in label_scans(
            s.get_bind(), lambda: labels.search(q=query, limit=500, offset=0, session=s))] == [True]
