"""Tests for pipeline/wikidata_cities.py (picking an artist's town from SPARQL results)."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wikidata_cities import Place, pick_places  # noqa: E402

E = "http://www.wikidata.org/entity/"


def row(artist: str, prop: str, place: str, label: str, mb: str = "") -> dict:
    binding = {
        "artist": {"value": E + artist},
        "prop": {"value": prop},
        "place": {"value": E + place},
        "placeLabel": {"value": label},
    }
    if mb:
        binding["mbArea"] = {"value": mb}
    return binding


def test_formation_place_beats_birthplace():
    places = pick_places([row("Q1", "P19", "Q100", "Leeds"), row("Q1", "P740", "Q200", "Sheffield")])
    assert places == {"Q1": Place("Sheffield", "", "Q200", "P740")}


def test_place_linked_to_musicbrainz_wins_then_lowest_qid():
    places = pick_places([
        row("Q1", "P19", "Q5", "Smalltown"),
        row("Q1", "P19", "Q9", "Bigcity", "mb-bigcity"),
        row("Q2", "P19", "Q9", "Bigcity"),
        row("Q2", "P19", "Q5", "Smalltown"),
    ])
    assert places["Q1"].name == "Bigcity" and places["Q1"].mbid == "mb-bigcity"
    assert places["Q2"].name == "Smalltown"


def test_unlabelled_or_odd_rows_are_skipped():
    assert pick_places([row("Q1", "P19", "Q77", "Q77"), row("Q2", "P31", "Q8", "Paris"), {}]) == {}


def test_musicbrainz_name_wins_when_the_place_is_linked():
    from wikidata_cities import musicbrainz_name

    names = {"mb-nyc": "New York"}
    assert musicbrainz_name(Place("New York City", "mb-nyc", "Q60", "P19"), names) == "New York"
    assert musicbrainz_name(Place("Smalltown", "", "Q5", "P19"), names) == "Smalltown"
    assert musicbrainz_name(Place("Elsewhere", "mb-unknown", "Q6", "P19"), names) == "Elsewhere"
