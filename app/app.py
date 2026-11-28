import os
from datetime import datetime, timezone

from bson import ObjectId
from bson.errors import InvalidId
from flask import Flask, jsonify, request
from pymongo import MongoClient

import ai

# static_folder="static" + static_url_path="" means files in app/static/
# are served from the site root, e.g. static/app.js -> /app.js
app = Flask(__name__, static_folder="static", static_url_path="")

# "mongo" is the service name from docker-compose.yml. Inside the Docker
# network, Compose makes that name resolve to the Mongo container.
mongo = MongoClient(os.environ.get("MONGO_URL", "mongodb://mongo:27017"))
db = mongo[os.environ.get("MONGO_DB", "idea_board")]  # tests use a separate DB
ideas = db["ideas"]  # our one collection


# --- Helpers ---------------------------------------------------------------

def to_json(doc):
    """Mongo docs use ObjectId, which JSON can't hold. Convert to strings."""
    return {
        "id": str(doc["_id"]),
        "parent_id": str(doc["parent_id"]) if doc["parent_id"] else None,
        "phrase": doc["phrase"],
        "description": doc.get("description", ""),
        "style": doc.get("style"),
        "related_ids": [str(r) for r in doc.get("related_ids", [])],
        "created_at": doc["created_at"].isoformat(),
    }


def parse_id(id_str):
    """Turn a URL id into an ObjectId, or None if it's malformed."""
    try:
        return ObjectId(id_str)
    except InvalidId:
        return None


def find_or_404(id_str):
    """Return (doc, None) or (None, error_response)."""
    oid = parse_id(id_str)
    doc = ideas.find_one({"_id": oid}) if oid else None
    if doc is None:
        return None, (jsonify(error="Idea not found"), 404)
    return doc, None


def validate_fields(data, require_phrase):
    """Check phrase/description from a request body.

    Returns (clean_fields, error_message). Only fields that were sent are
    included, so PATCH can update just one of them.
    """
    clean = {}
    if "phrase" in data or require_phrase:
        phrase = str(data.get("phrase") or "").strip()
        if not phrase:
            return None, "Phrase is required"
        if len(phrase) > ai.MAX_PHRASE:
            return None, f"Phrase must be {ai.MAX_PHRASE} characters or fewer"
        clean["phrase"] = phrase
    if "description" in data:
        desc = str(data.get("description") or "").strip()
        if len(desc) > ai.MAX_DESCRIPTION:
            return None, f"Description must be {ai.MAX_DESCRIPTION} characters or fewer"
        clean["description"] = desc
    return clean, None


def new_doc(phrase, description="", style=None, parent_id=None, related_ids=()):
    return {
        "parent_id": parent_id,          # None = a theme the user typed (a root)
        "phrase": phrase,
        "description": description,
        "style": style,
        "related_ids": list(related_ids),  # links to older roots with similar embeddings
        "created_at": datetime.now(timezone.utc),
    }


def spawn_children(parent):
    """Ask the AI for related themes and save them as children of `parent`.

    Returns the list of inserted docs. Raises ai.SuggestionError on failure.
    """
    # Existing children's phrases, so expanding twice doesn't repeat ideas.
    avoid = [c["phrase"] for c in ideas.find({"parent_id": parent["_id"]})]
    cards = ai.suggest(parent["phrase"], parent.get("description", ""), avoid)
    docs = [new_doc(c["phrase"], c["description"], c["style"], parent["_id"]) for c in cards]
    ideas.insert_many(docs)  # insert_many fills in each doc's _id
    return docs


# --- Pages -----------------------------------------------------------------

@app.get("/")
def index():
    return app.send_static_file("index.html")


@app.get("/api/health")
def health():
    """Quick check that Flask is up AND can reach MongoDB."""
    try:
        mongo.admin.command("ping")
        return jsonify(status="ok", mongo="ok")
    except Exception as e:
        return jsonify(status="error", mongo=str(e)), 503


# --- REST API: ideas -------------------------------------------------------

@app.get("/api/ideas")
def list_ideas():
    """READ all. The frontend builds the graph: each idea is a node, and
    parent_id / related_ids links are edges."""
    # Projection {"embedding": 0} skips the big vectors; the browser never needs them.
    return jsonify([to_json(d) for d in ideas.find({}, {"embedding": 0}).sort("created_at", 1)])


@app.get("/api/ideas/<id_str>")
def get_idea(id_str):
    """READ one."""
    doc, err = find_or_404(id_str)
    if err:
        return err
    return jsonify(to_json(doc))


@app.post("/api/ideas")
def create_idea():
    """CREATE a root theme. The chat model tags its style, the embedding model
    links it to related themes already on the board, and the chat model
    spawns connected suggestions.

    If the AI fails, the theme is still saved; we return it with an
    `ai_error` so the UI can say so and offer Expand as a retry.
    """
    fields, error = validate_fields(request.get_json(silent=True) or {}, require_phrase=True)
    if error:
        return jsonify(error=error), 400

    errors = []
    try:
        style = ai.classify(fields["phrase"])
    except ai.SuggestionError as e:
        style = None
        errors.append(str(e))

    # Link to existing themes whose embedding points the same way as this one.
    vector, related = None, []
    try:
        vector = ai.embed(fields["phrase"])
        for other in ideas.find({"parent_id": None, "embedding": {"$exists": True}},
                                {"embedding": 1}):
            if ai.similarity(vector, other["embedding"]) >= ai.RELATED_THRESHOLD:
                related.append(other["_id"])
    except ai.SuggestionError as e:
        errors.append(str(e))

    root = new_doc(fields["phrase"], fields.get("description", ""), style, related_ids=related)
    if vector:
        root["embedding"] = vector  # stored so later themes can compare to it
    ideas.insert_one(root)

    created = [root]
    try:
        created += spawn_children(root)
    except ai.SuggestionError as e:
        errors.append(str(e))

    return jsonify(created=[to_json(d) for d in created],
                   ai_error="; ".join(errors) or None), 201


@app.post("/api/ideas/<id_str>/expand")
def expand_idea(id_str):
    """CREATE more suggestions branching off an existing idea."""
    parent, err = find_or_404(id_str)
    if err:
        return err
    try:
        children = spawn_children(parent)
    except ai.SuggestionError as e:
        return jsonify(error=f"AI suggestion failed: {e}"), 502
    return jsonify(created=[to_json(d) for d in children]), 201


@app.patch("/api/ideas/<id_str>")
def update_idea(id_str):
    """UPDATE phrase and/or description."""
    doc, err = find_or_404(id_str)
    if err:
        return err
    fields, error = validate_fields(request.get_json(silent=True) or {}, require_phrase=False)
    if error:
        return jsonify(error=error), 400
    if not fields:
        return jsonify(error="Nothing to update"), 400

    ideas.update_one({"_id": doc["_id"]}, {"$set": fields})
    return jsonify(to_json(ideas.find_one({"_id": doc["_id"]})))


@app.delete("/api/ideas/<id_str>")
def delete_idea(id_str):
    """DELETE an idea and its whole subtree.

    Walks down level by level (breadth-first): find the children of
    everything in the current level, add them, repeat until none are left.
    """
    doc, err = find_or_404(id_str)
    if err:
        return err

    to_delete = [doc["_id"]]
    level = [doc["_id"]]
    while level:
        level = [c["_id"] for c in ideas.find({"parent_id": {"$in": level}}, {"_id": 1})]
        to_delete += level

    ideas.delete_many({"_id": {"$in": to_delete}})
    # Remove links from other themes that pointed at a deleted one.
    ideas.update_many({"related_ids": {"$in": to_delete}},
                      {"$pull": {"related_ids": {"$in": to_delete}}})
    # Return the ids so the frontend can remove exactly those nodes.
    return jsonify(deleted=[str(i) for i in to_delete])


# --- Stats -----------------------------------------------------------------

@app.get("/api/stats")
def stats():
    """Count the themes users typed (roots), grouped by style, for the pie chart.

    The aggregation pipeline runs inside MongoDB: $match filters to roots,
    then $group buckets them by style and sums 1 per doc.
    """
    pipeline = [
        {"$match": {"parent_id": None}},
        {"$group": {"_id": "$style", "count": {"$sum": 1}}},
    ]
    counts = {s: 0 for s in ai.STYLES}  # every style present, even at 0
    untagged = 0
    for row in ideas.aggregate(pipeline):
        if row["_id"] in counts:
            counts[row["_id"]] = row["count"]
        else:
            untagged += row["count"]  # AI failed to tag these
    return jsonify(counts=counts, untagged=untagged, total=sum(counts.values()) + untagged)
