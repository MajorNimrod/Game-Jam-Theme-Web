"""Suggestion generator.

app.py only ever calls suggest(). Which backend runs is picked by the
AI_MODE env var, so the routes never change when we swap mock -> Ollama.
"""
import os
import random

DIRECTIONS = ["mechanic", "setting", "twist", "character", "tone"]
COUNT = 5  # suggestions per call


class SuggestionError(Exception):
    """Raised when the AI backend fails or returns unusable output."""


def suggest(phrase, description="", avoid=()):
    """Return a list of COUNT dicts: {phrase, description, direction}.

    phrase/description: the card we're branching from.
    avoid: phrases that already exist nearby, so we don't repeat them.
    """
    mode = os.environ.get("AI_MODE", "mock")
    if mode == "mock":
        return _mock(phrase)
    raise SuggestionError(f"Unknown AI_MODE: {mode}")


# --- Mock backend: fake but plausible cards, no model needed ---------------

_MOCK = {
    "mechanic": ("{p}, but you can only move when it's quiet",
                 "A core rule built on '{p}': every action makes noise, and noise has a cost."),
    "setting": ("{p} in a sinking city",
                "Take '{p}' and drop it in a city slowly going underwater."),
    "twist": ("{p}, reversed",
              "Flip '{p}' on its head: the player is the thing they'd normally fight."),
    "character": ("A tiny hero who fears {p}",
                  "Tell '{p}' through a small character whose biggest fear is the theme itself."),
    "tone": ("{p} as a cozy game",
             "Make '{p}' calm and warm: no fail state, just discovery."),
}


def _mock(phrase):
    cards = []
    for direction in random.sample(DIRECTIONS, COUNT):
        title, desc = _MOCK[direction]
        cards.append({
            "phrase": title.format(p=phrase),
            "description": desc.format(p=phrase),
            "direction": direction,
        })
    return cards
