"""POST /api/cart/batch queues many labels in one request and one transaction.

Each label is added exactly as POST /api/cart with ``dedupe: true`` would add
it (same auth, station scope, trunk modes and refusals), so "Add all 36" is one
request that either queues everything or nothing.
"""
import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlmodel import select

from app.api import cart
from app.auth_station import cart_sid
from app.models import CartItem, Station
from test_cart_dedupe import add, cart_db, label_id, rows  # noqa: F401  (fixture)
from test_cart_jobs import db  # noqa: F401  (fixture)
from test_station_projects import other, station  # noqa: F401  (fixture)
from test_stations import admin, client, login  # noqa: F401  (fixture)


def batch(s, texts, sid="tablet", **body):
    ids = [label_id(s, text) for text in texts]
    return cart.add_batch(cart.BatchAddRequest(sid=sid, label_ids=ids, **body), s)


def test_queues_each_label_in_request_order(cart_db):
    s, _ = cart_db
    result = batch(s, ["LEG 1.3", "LEG 1.1", "LEG 2.2"])
    assert (result.added, result.skipped) == (3, 0)
    assert [item.left_text for item in result.items] == ["LEG 1.3", "LEG 1.1", "LEG 2.2"]
    assert rows(s) == [("LEG 1.3", "queued"), ("LEG 1.1", "queued"), ("LEG 2.2", "queued")]
    # Items are cart rows, the same shape GET /api/cart returns.
    assert result.items == [item for item in cart.list_cart("tablet", s)]


def test_labels_already_queued_in_this_cart_are_skipped(cart_db):
    s, _ = cart_db
    add(s, "LEG 1.1")
    add(s, "LEG 1.2", sid="other-tablet")
    result = batch(s, ["LEG 1.1", "LEG 1.2", "LEG 1.1"])
    assert (result.added, result.skipped) == (1, 1)
    assert [item.left_text for item in result.items] == ["LEG 1.2"]
    assert rows(s) == [("LEG 1.1", "queued"), ("LEG 1.2", "queued")]


def test_a_label_waiting_for_a_check_is_added_again(cart_db):
    s, _ = cart_db
    first = add(s, "LEG 1.1")
    row = s.get(CartItem, first.id)
    row.status = "uncertain"
    s.add(row); s.commit()
    result = batch(s, ["LEG 1.1"])
    assert (result.added, result.skipped) == (1, 0)
    assert rows(s) == [("LEG 1.1", "uncertain"), ("LEG 1.1", "queued")]


def test_with_trunk_queues_each_trunk_once(cart_db):
    s, _ = cart_db
    result = batch(s, ["LEG 1.1", "LEG 1.2", "LEG 1.3", "LEG 2.1"], trunk="with")
    assert (result.added, result.skipped) == (6, 0)
    assert rows(s) == [("LEG 1.1", "queued"), ("TRUNK 1", "queued"), ("LEG 1.2", "queued"),
                       ("LEG 1.3", "queued"), ("LEG 2.1", "queued"), ("TRUNK 2", "queued")]


def test_a_trunk_already_in_the_cart_is_skipped_whatever_its_state(cart_db):
    # The same rule as POST /api/cart: a trunk with any row in this cart is
    # not queued again.
    s, _ = cart_db
    trunk = add(s, "LEG 1.1", trunk="only")
    row = s.get(CartItem, trunk.id)
    row.status = "uncertain"
    s.add(row); s.commit()
    result = batch(s, ["LEG 1.2", "LEG 1.3"], trunk="only")
    assert (result.added, result.skipped) == (0, 1)
    assert result.items == []
    assert rows(s) == [("TRUNK 1", "uncertain")]


def test_trunk_only_queues_just_the_trunks(cart_db):
    s, _ = cart_db
    result = batch(s, ["LEG 2.1", "LEG 1.1", "LEG 2.3"], trunk="only")
    assert (result.added, result.skipped) == (2, 0)
    assert rows(s) == [("TRUNK 2", "queued"), ("TRUNK 1", "queued")]


def test_a_missing_label_refuses_the_whole_batch(cart_db):
    s, _ = cart_db
    ids = [label_id(s, "LEG 1.1"), label_id(s, "LEG 1.2"), 99999]
    with pytest.raises(HTTPException) as refused:
        cart.add_batch(cart.BatchAddRequest(sid="tablet", label_ids=ids), s)
    assert (refused.value.status_code, refused.value.detail) == (404, "Label not found")
    assert rows(s) == []


def test_a_trunk_refusal_refuses_the_whole_batch_with_the_same_words(cart_db):
    s, _ = cart_db
    with pytest.raises(HTTPException) as single:
        add(s, "OLD LEG", trunk="with")
    with pytest.raises(HTTPException) as refused:
        batch(s, ["LEG 1.1", "LEG 2.1", "OLD LEG"], trunk="with")
    assert (refused.value.status_code, refused.value.detail) == (single.value.status_code, single.value.detail)
    assert "no trunk number" in refused.value.detail
    assert rows(s) == []


def test_a_batch_holds_one_to_five_hundred_labels():
    assert len(cart.BatchAddRequest(sid="x", label_ids=list(range(500))).label_ids) == 500
    for size in (0, 501):
        with pytest.raises(ValidationError):
            cart.BatchAddRequest(sid="x", label_ids=list(range(1, size + 1)))
    assert cart.BatchAddRequest(sid="x", label_ids=[1]).trunk == "none"


def test_adding_while_the_cart_prints_is_allowed_like_a_single_add(cart_db):
    s, _ = cart_db
    first = add(s, "LEG 1.1")
    row = s.get(CartItem, first.id)
    row.status = "printing"
    s.add(row); s.commit()
    assert batch(s, ["LEG 1.2"]).added == 1


# --- over HTTP: same auth, namespace and station scope as POST /api/cart ---


def test_the_route_is_an_operator_route(client):
    from app.auth_admin import require_admin
    [route] = [r for r in cart.router.routes if r.path == "/api/cart/batch"]
    assert route.methods == {"POST"}
    assert not any(dep.call is require_admin for dep in route.dependant.dependencies)


def test_a_station_batch_lands_in_its_own_cart(client, db):
    s = db[0]
    created = station(client, "plano")
    headers = login(client, "plano")
    response = client.post("/api/cart/batch", headers=headers, json={"sid": "tab", "label_ids": [1, 2]})
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == {"added", "skipped", "items"}
    assert (body["added"], body["skipped"]) == (2, 0)
    assert [item["label_id"] for item in body["items"]] == [1, 2]
    listed = client.get("/api/cart", params={"sid": "tab"}, headers=headers).json()
    assert [item["id"] for item in listed] == [item["id"] for item in body["items"]]
    namespace = cart_sid("tab", s.get(Station, created["id"]))
    s.expire_all()
    assert len(s.exec(select(CartItem).where(CartItem.session_id == namespace)).all()) == 2
    again = client.post("/api/cart/batch", headers=headers, json={"sid": "tab", "label_ids": [2, 1]}).json()
    assert (again["added"], again["skipped"], again["items"]) == (0, 2, [])


def test_a_label_outside_the_station_projects_is_refused_exactly_as_a_single_add(client, db, other):
    s = db[0]
    other_label = other[3]
    station(client, "limited", [1])
    headers = login(client, "limited")
    single = client.post("/api/cart", headers=headers, json={"sid": "tab", "label_id": other_label})
    refused = client.post("/api/cart/batch", headers=headers, json={"sid": "tab", "label_ids": [1, other_label]})
    assert single.status_code == refused.status_code == 404
    assert refused.json() == single.json() == {"detail": "Label not found"}
    assert client.get("/api/cart", params={"sid": "tab"}, headers=headers).json() == []


def test_the_same_guards_as_a_single_add(client, db):
    station(client, "plano")
    body = {"sid": "tab", "label_ids": [1]}
    assert client.post("/api/cart/batch", json=body).status_code == 401
    assert client.post("/api/cart", json={"sid": "tab", "label_id": 1}).status_code == 401
    # An admin token is accepted as "no station", like POST /api/cart, and may
    # not pick a station's namespace.
    assert client.post("/api/cart/batch", headers=admin(), json=body).status_code == 200
    stolen = {"sid": "station:1:abc", "label_ids": [1]}
    response = client.post("/api/cart/batch", headers=admin(), json=stolen)
    assert (response.status_code, response.json()) == (400, {"detail": "Invalid cart session"})
    assert client.post("/api/cart/batch", headers=admin(), json={"sid": "tab", "label_ids": []}).status_code == 422
    too_many = {"sid": "tab", "label_ids": list(range(1, 502))}
    assert client.post("/api/cart/batch", headers=admin(), json=too_many).status_code == 422
