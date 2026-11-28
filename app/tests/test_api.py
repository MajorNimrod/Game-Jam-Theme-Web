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
    for name in ("ideas", "history"):  # start every test with empty collections
        db[name].delete_many({})
    yield app.test_client()
    for name in ("ideas", "history"):
        db[name].delete_many({})


def make_theme(client, phrase="Gravity"):
    return client.post("/api/ideas", json={"phrase": phrase}).get_json()["created"]


def test_create_spawns_children(client):
    created = make_theme(client)
    root, children = created[0], created[1:]
    assert root["phrase"] == "Gravity"
    assert root["parent_id"] is None
    assert root["style"] in ai.STYLES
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
    monkeypatch.setattr(ai, "classify", broken)
    monkeypatch.setattr(ai, "embed", broken)

    r = client.post("/api/ideas", json={"phrase": "Gravity"})
    body = r.get_json()
    assert r.status_code == 201
    assert len(body["created"]) == 1
    assert body["created"][0]["style"] is None
    assert "model offline" in body["ai_error"]


# Hand-made "embeddings": Fire and Flames point almost the same way, Ocean doesn't.
FAKE_VECTORS = {"Fire": [1.0, 0.1], "Flames": [0.9, 0.2], "Ocean": [0.0, 1.0]}


@pytest.fixture
def fake_embed(monkeypatch):
    monkeypatch.setattr(ai, "embed", lambda phrase: FAKE_VECTORS[phrase])


def test_related_themes_get_linked(client, fake_embed):
    fire = make_theme(client, "Fire")[0]
    ocean = make_theme(client, "Ocean")[0]
    flames = make_theme(client, "Flames")[0]
    assert flames["related_ids"] == [fire["id"]]
    assert ocean["related_ids"] == []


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


def test_delete_removes_links_to_deleted_theme(client, fake_embed):
    old = make_theme(client, "Fire")[0]
    new = make_theme(client, "Flames")[0]
    assert new["related_ids"] == [old["id"]]
    client.delete(f"/api/ideas/{old['id']}")
    assert client.get(f"/api/ideas/{new['id']}").get_json()["related_ids"] == []


def test_list_hides_embeddings(client):
    make_theme(client)
    assert all("embedding" not in i for i in client.get("/api/ideas").get_json())


def test_stats_counts_only_typed_themes(client, monkeypatch):
    monkeypatch.setattr(ai, "classify", lambda phrase: "mood")
    make_theme(client, "Rage")
    make_theme(client, "Calm")
    body = client.get("/api/stats").get_json()
    assert body["counts"]["mood"] == 2   # children are not counted
    assert body["total"] == 2
    assert set(body["counts"]) == set(ai.STYLES)


# --- Delete all + undo / redo -------------------------------------------------

def ids_on_board(client):
    return sorted(i["id"] for i in client.get("/api/ideas").get_json())


def test_delete_all(client):
    make_theme(client, "A")
    make_theme(client, "B")
    r = client.delete("/api/ideas")
    assert r.get_json()["deleted"] == 2 * (1 + ai.COUNT)
    assert ids_on_board(client) == []


def test_nothing_to_undo_is_409(client):
    assert client.post("/api/history/undo").status_code == 409
    assert client.post("/api/history/redo").status_code == 409


def test_undo_and_redo_add(client):
    make_theme(client, "Rage")
    full = ids_on_board(client)

    r = client.post("/api/history/undo")
    assert r.get_json()["done"] == 'add "Rage"'
    assert ids_on_board(client) == []

    client.post("/api/history/redo")
    assert ids_on_board(client) == full  # same ids come back


def test_undo_edit_restores_old_text(client):
    root = make_theme(client)[0]
    client.patch(f"/api/ideas/{root['id']}", json={"phrase": "Changed"})
    client.post("/api/history/undo")
    assert client.get(f"/api/ideas/{root['id']}").get_json()["phrase"] == "Gravity"
    assert len(ids_on_board(client)) == 1 + ai.COUNT  # no duplicates


def test_undo_delete_restores_subtree_and_links(client, fake_embed):
    fire = make_theme(client, "Fire")[0]
    flames = make_theme(client, "Flames")[0]
    before = ids_on_board(client)

    client.delete(f"/api/ideas/{fire['id']}")
    client.post("/api/history/undo")

    assert ids_on_board(client) == before
    assert client.get(f"/api/ideas/{flames['id']}").get_json()["related_ids"] == [fire["id"]]


def test_undo_delete_all(client):
    make_theme(client, "A")
    before = ids_on_board(client)
    client.delete("/api/ideas")
    client.post("/api/history/undo")
    assert ids_on_board(client) == before


def test_new_change_clears_redo(client):
    make_theme(client, "A")
    client.post("/api/history/undo")
    assert client.get("/api/history").get_json()["redo"] == 'add "A"'
    make_theme(client, "B")
    assert client.get("/api/history").get_json() == {"undo": 'add "B"', "redo": None}
