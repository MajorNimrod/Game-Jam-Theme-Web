"""Tests for cleaning up raw model output. No model needed."""
import json

import pytest

import ai


def raw(themes):
    return json.dumps({"themes": themes})


# --- validate_suggestions --------------------------------------------------

def test_valid_output_passes():
    cards = ai.validate_suggestions(raw([{"phrase": "Echoes", "description": "Sound maps the world.", "style": "concept"}]))
    assert cards == [{"phrase": "Echoes", "description": "Sound maps the world.", "style": "concept"}]


def test_not_json_raises():
    with pytest.raises(ai.SuggestionError):
        ai.validate_suggestions("Sure! Here are some themes: ...")


def test_drops_blank_and_duplicate_phrases():
    cards = ai.validate_suggestions(raw([
        {"phrase": "  ", "description": "x", "style": "mood"},
        {"phrase": "Echoes", "description": "x", "style": "mood"},
        {"phrase": "ECHOES", "description": "x", "style": "mood"},
        {"phrase": "Already here", "description": "x", "style": "mood"},
    ]), avoid=["Already here"])
    assert [c["phrase"] for c in cards] == ["Echoes"]


def test_unknown_style_becomes_none_and_long_text_is_trimmed():
    card = ai.validate_suggestions(raw([{"phrase": "P" * 200, "description": "D" * 900, "style": "vibes"}]))[0]
    assert card["style"] is None
    assert len(card["phrase"]) == ai.MAX_PHRASE
    assert len(card["description"]) == ai.MAX_DESCRIPTION


def test_nothing_usable_raises():
    with pytest.raises(ai.SuggestionError):
        ai.validate_suggestions(raw([{"phrase": ""}]))


# --- validate_style ----------------------------------------------------------

def test_style_passes_when_known():
    assert ai.validate_style(json.dumps({"style": "mood"})) == "mood"


def test_unknown_style_is_none():
    assert ai.validate_style(json.dumps({"style": "angry"})) is None


# --- similarity ----------------------------------------------------------------

def test_similarity_same_direction_is_1():
    assert ai.similarity([1, 2], [2, 4]) == pytest.approx(1.0)  # length doesn't matter


def test_similarity_unrelated_is_0():
    assert ai.similarity([1, 0], [0, 1]) == pytest.approx(0.0)


def test_similarity_zero_vector_is_safe():
    assert ai.similarity([0, 0], [1, 1]) == 0.0
