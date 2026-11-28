import os

from flask import Flask, jsonify
from pymongo import MongoClient

# static_folder="static" + static_url_path="" means files in app/static/
# are served from the site root, e.g. static/app.js -> /app.js
app = Flask(__name__, static_folder="static", static_url_path="")

# "mongo" is the service name from docker-compose.yml. Inside the Docker
# network, Compose makes that name resolve to the Mongo container.
mongo = MongoClient(os.environ.get("MONGO_URL", "mongodb://mongo:27017"))
db = mongo["idea_board"]
ideas = db["ideas"]  # our one collection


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
