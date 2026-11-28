"""AI helpers. Three jobs, two local models:

- suggest():  chat model writes related themes       (llama3.1:8b)
- classify(): chat model tags a theme with a style   (llama3.1:8b)
- embed():    embedding model turns a theme into a vector, so similar() can
              measure how related two themes are     (nomic-embed-text)

app.py only calls these functions. Which backend runs is picked by the
AI_MODE env var, so the routes never change when we swap mock <-> Ollama.
"""
import json
import math
import os
import random
import zlib

import requests

# Theme styles. Every card gets one; the pie chart counts them for your themes.
STYLES = ["mood", "gimmick", "world", "concept", "twist"]
STYLE_GUIDE = (
    "mood = a feeling or tone (e.g. 'Rage', 'Cozy apocalypse'); "
    "gimmick = a rule or restriction (e.g. 'One button', 'Only one'); "
    "world = a place or setting (e.g. 'Under the sea', 'Tiny world'); "
    "concept = an abstract idea (e.g. 'Balance', 'Connections'); "
    "twist = a reversal or surprise (e.g. 'Roles reversed', 'It's not what it seems')."
)
COUNT = 5  # suggestions per call
MAX_PHRASE = 80
MAX_DESCRIPTION = 500

# Two themes count as related when their embeddings' cosine similarity is at
# least this. Picked by testing: same-meaning pairs (Rage/Fury, Under the sea/
# Deep ocean) scored 0.77-0.92, unrelated pairs scored 0.72 or lower.
RELATED_THRESHOLD = 0.76


class SuggestionError(Exception):
    """Raised when the AI backend fails or returns unusable output."""


def _mode():
    mode = os.environ.get("AI_MODE", "mock")
    if mode not in ("mock", "ollama"):
        raise SuggestionError(f"Unknown AI_MODE: {mode}")
    return mode


def suggest(phrase, description="", avoid=()):
    """Return up to COUNT related themes: [{phrase, description, style}].

    phrase/description: the card we're branching from.
    avoid: phrases already on the board nearby, so we don't repeat them.
    """
    if _mode() == "mock":
        return _mock_suggest(phrase)
    content = _ollama_chat(SUGGEST_PROMPT, build_suggest_prompt(phrase, description, avoid), SUGGEST_SCHEMA)
    return validate_suggestions(content, avoid)


def classify(phrase):
    """Tag a theme the user typed with one of STYLES (or None)."""
    if _mode() == "mock":
        return random.choice(STYLES)
    # temperature 0: classifying is a judgment call, not creative writing,
    # so we want the same answer every time.
    content = _ollama_chat(CLASSIFY_PROMPT, f"Theme: {phrase}", CLASSIFY_SCHEMA, temperature=0)
    return validate_style(content)


def embed(phrase):
    """Turn a theme into a vector (list of floats). Similar meaning -> similar vector."""
    if _mode() == "mock":
        return _mock_embed(phrase)
    url = os.environ.get("OLLAMA_URL", "http://ollama:11434") + "/api/embed"
    body = {
        "model": os.environ.get("OLLAMA_EMBED_MODEL", "nomic-embed-text"),
        # nomic-embed-text expects a task prefix; "clustering" = grouping similar texts.
        "input": f"clustering: {phrase}",
        "keep_alive": "30m",
    }
    try:
        res = requests.post(url, json=body, timeout=60)
        res.raise_for_status()
        return res.json()["embeddings"][0]
    except requests.RequestException as e:
        raise SuggestionError(f"Could not reach the embedding model ({e.__class__.__name__})") from e
    except (KeyError, IndexError, ValueError) as e:
        raise SuggestionError("Embedding model sent an unexpected response") from e


def similarity(a, b):
    """Cosine similarity: the angle between two vectors, from -1 to 1.

    1 = pointing the same way (same meaning), ~0 = unrelated. We compare
    direction, not length, which is why we divide by both lengths.
    """
    dot = sum(x * y for x, y in zip(a, b))
    norms = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    return dot / norms if norms else 0.0


# --- Prompts and JSON schemas ----------------------------------------------
# The schema goes in Ollama's `format` field. Ollama constrains the model's
# output to match it, so we get parseable JSON instead of free text.

SUGGEST_PROMPT = (
    "You are a game jam theme brainstorming partner. A game jam theme is a short "
    "prompt (1-5 words) that every participant builds a game around, like "
    "'Only one', 'Roles reversed', 'Out of control' or 'Tiny world'. "
    "Given a theme, suggest new, related game jam THEMES. Do not pitch games. "
    "Each suggestion has a short theme phrase (1-5 words) and a 1-2 sentence "
    "description of the ways jam participants could interpret that theme. "
    f"Give exactly {COUNT} themes, each with a different style: {STYLE_GUIDE} "
    "Every suggestion must clearly connect to the given theme. "
    "Never use the style name itself in the phrase."
)

SUGGEST_SCHEMA = {
    "type": "object",
    "properties": {
        "themes": {
            "type": "array",
            "minItems": COUNT,   # forces the model to give exactly COUNT
            "maxItems": COUNT,
            "items": {
                "type": "object",
                "properties": {
                    "phrase": {"type": "string"},
                    "description": {"type": "string"},
                    "style": {"type": "string", "enum": STYLES},
                },
                "required": ["phrase", "description", "style"],
            },
        }
    },
    "required": ["themes"],
}

CLASSIFY_PROMPT = f"You sort game jam themes. Pick the one style that best fits the theme: {STYLE_GUIDE}"

CLASSIFY_SCHEMA = {
    "type": "object",
    "properties": {"style": {"type": "string", "enum": STYLES}},
    "required": ["style"],
}


def build_suggest_prompt(phrase, description, avoid):
    prompt = f"Theme: {phrase}"
    if description:
        prompt += f"\nDetails: {description}"
    if avoid:
        prompt += "\nAlready on the board (do not repeat these): " + "; ".join(avoid)
    return prompt


# --- Ollama chat call --------------------------------------------------------

def _ollama_chat(system, user, schema, temperature=0.9):
    """Send one chat request to Ollama and return the reply text (JSON)."""
    url = os.environ.get("OLLAMA_URL", "http://ollama:11434") + "/api/chat"
    body = {
        "model": os.environ.get("OLLAMA_MODEL", "llama3.1:8b"),
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "format": schema,
        "stream": False,              # one complete JSON response, not chunks
        "keep_alive": "30m",          # keep the model in VRAM so later calls are fast
        "options": {"temperature": temperature},  # higher = more random/creative
    }
    try:
        # Long timeout: the very first call has to load the model into VRAM.
        res = requests.post(url, json=body, timeout=180)
        res.raise_for_status()
        return res.json()["message"]["content"]
    except requests.RequestException as e:
        raise SuggestionError(f"Could not reach the AI model ({e.__class__.__name__})") from e
    except (KeyError, ValueError) as e:
        raise SuggestionError("AI model sent an unexpected response") from e


# --- Validation: never trust model output ----------------------------------

def _load(content):
    try:
        data = json.loads(content)
    except (ValueError, TypeError) as e:
        raise SuggestionError("AI model returned invalid JSON") from e
    if not isinstance(data, dict):
        raise SuggestionError("AI model returned invalid JSON")
    return data


def validate_suggestions(content, avoid=()):
    """Turn raw JSON text into clean cards: drop malformed items, trim
    lengths, skip duplicates. Raises if nothing usable is left."""
    items = _load(content).get("themes")
    if not isinstance(items, list):
        raise SuggestionError("AI model returned invalid JSON")

    seen = {a.strip().lower() for a in avoid}
    cards = []
    for item in items:
        if not isinstance(item, dict):
            continue
        phrase = str(item.get("phrase", "")).strip()[:MAX_PHRASE]
        desc = str(item.get("description", "")).strip()[:MAX_DESCRIPTION]
        style = item.get("style")
        if not phrase or phrase.lower() in seen:
            continue
        if style not in STYLES:
            style = None
        seen.add(phrase.lower())
        cards.append({"phrase": phrase, "description": desc, "style": style})

    if not cards:
        raise SuggestionError("AI model returned no usable ideas")
    return cards[:COUNT]


def validate_style(content):
    style = _load(content).get("style")
    return style if style in STYLES else None


# --- Mock backend: fake but plausible, no model needed ---------------------

_MOCK = {
    "mood": ("Angry {p}", "Read '{p}' through rage: what makes the player furious, and what do they do about it?"),
    "gimmick": ("{p} with one button", "Interpret '{p}' with a single-input control scheme."),
    "world": ("{p} underground", "Set '{p}' somewhere dark and deep below the surface."),
    "concept": ("The cost of {p}", "Explore what '{p}' takes away from the player."),
    "twist": ("{p}, reversed", "Flip '{p}': what if the player is on the other side?"),
}


def _mock_suggest(phrase):
    cards = []
    for style in random.sample(STYLES, COUNT):
        title, desc = _MOCK[style]
        cards.append({"phrase": title.format(p=phrase), "description": desc.format(p=phrase), "style": style})
    return cards


def _mock_embed(phrase, dims=64):
    """Fake 'bag of words' vector: each word bumps one slot. Themes with the
    same words point the same way, which is a crude stand-in for meaning."""
    vec = [0.0] * dims
    for word in phrase.lower().split():
        vec[zlib.crc32(word.encode()) % dims] += 1.0
    return vec
