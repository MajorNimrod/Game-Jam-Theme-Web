"""API tests. Run inside the container (uses the real Mongo, separate DB):

    docker compose exec web pytest
"""
import os

# Must be set BEFORE importing app, because app.py reads them at import time.
os.environ["MONGO_DB"] = "idea_board_test"
os.environ["AI_MODE"] = "mock"

import pytest  # noqa: E402

import ai  # noqa: E402
from app import app, db  # noqa: E402


@pytest.fixture
def client():
    db.ideas.delete_many({})  # start every test with an empty collection
    yield app.test_client()
    db.ideas.delete_many({})


def make_theme(client, phrase="Gravity"):
    return client.post("/api/ideas", json={"phrase": phrase}).get_json()["created"]


def test_create_spawns_children(client):
    created = make_theme(client)
    root, children = created[0], created[1:]
    assert root["phrase"] == "Gravity"
    assert root["parent_id"] is None
    assert len(children) == ai.COUNT
    assert all(c["parent_id"] == root["id"] for c in children)


def test_create_requires_phrase(client):
    r = client.post("/api/ideas", json={"phrase": "   "})
    assert r.status_code == 400
    assert "required" in r.get_json()["error"]


def test_create_keeps_theme_when_ai_fails(client, monkeypatch):
    def broken(*args, **kwargs):
        raise ai.SuggestionError("model offline")
    monkeypatch.setattr(ai, "suggest", broken)

    r = client.post("/api/ideas", json={"phrase": "Gravity"})
    body = r.get_json()
    assert r.status_code == 201
    assert len(body["created"]) == 1
    assert body["ai_error"] == "model offline"


def test_list_and_get(client):
    root = make_theme(client)[0]
    assert len(client.get("/api/ideas").get_json()) == 1 + ai.COUNT
    assert client.get(f"/api/ideas/{root['id']}").get_json()["phrase"] == "Gravity"


def test_get_bad_id_is_404(client):
    assert client.get("/api/ideas/not-an-id").status_code == 404


def test_update(client):
    root = make_theme(client)[0]
    r = client.patch(f"/api/ideas/{root['id']}", json={"description": "Back of the card"})
    assert r.status_code == 200
    assert r.get_json()["description"] == "Back of the card"
    assert r.get_json()["phrase"] == "Gravity"  # untouched


def test_expand_adds_children(client):
    child = make_theme(client)[1]
    r = client.post(f"/api/ideas/{child['id']}/expand")
    assert r.status_code == 201
    assert all(c["parent_id"] == child["id"] for c in r.get_json()["created"])


def test_delete_removes_subtree(client):
    other = make_theme(client, "Other theme")[0]  # must survive
    root, child = make_theme(client)[:2]
    client.post(f"/api/ideas/{child['id']}/expand")  # grandchildren

    r = client.delete(f"/api/ideas/{root['id']}")
    assert len(r.get_json()["deleted"]) == 1 + ai.COUNT + ai.COUNT

    remaining = client.get("/api/ideas").get_json()
    assert {i["id"] for i in remaining} >= {other["id"]}
    assert all(i["phrase"] != "Gravity" for i in remaining)
