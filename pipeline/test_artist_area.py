"""Tests for artist_area.py (the artist's home city from MusicBrainz areas)."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from artist_area import NO_CITY, City, compact_area, extract_city  # noqa: E402

LIVERPOOL = {"id": "liverpool-id", "name": "Liverpool", "type": "City"}
BROOKLYN = {"id": "brooklyn-id", "name": "Brooklyn", "type": "District"}
UK = {"id": "uk-id", "name": "United Kingdom", "type": "Country", "iso-3166-1-codes": ["GB"]}
ENGLAND = {"id": "england-id", "name": "England", "type": "Subdivision"}


def test_begin_area_city_comes_first():
    artist = {"begin-area": LIVERPOOL, "area": BROOKLYN}
    assert extract_city(artist) == City("Liverpool", "liverpool-id")


def test_falls_back_to_area_when_begin_area_is_not_a_city():
    artist = {"begin-area": ENGLAND, "area": BROOKLYN}
    assert extract_city(artist) == City("Brooklyn", "brooklyn-id")


def test_country_or_subdivision_only_is_no_city():
    assert extract_city({"begin-area": ENGLAND, "area": UK}) == NO_CITY
    assert extract_city({}) == NO_CITY


def test_municipality_counts_and_untyped_area_does_not():
    assert extract_city({"area": {"id": "m", "name": "Espoo", "type": "Municipality"}}).name == "Espoo"
    assert extract_city({"area": {"id": "x", "name": "Somewhere"}}) == NO_CITY


def test_old_begin_area_key_and_messy_values():
    assert extract_city({"begin_area": LIVERPOOL}).name == "Liverpool"
    assert extract_city({"begin-area": {"type": "City", "name": "  "}}) == NO_CITY
    assert extract_city({"area": "London"}) == NO_CITY
    assert extract_city({"area": {"type": "City", "name": " Oslo "}}) == City("Oslo", "")


def test_compact_area_keeps_what_the_pipeline_reads():
    full = {**UK, "sort-name": "United Kingdom", "disambiguation": "", "type-id": "t"}
    assert compact_area(full) == UK
    assert compact_area(None) is None
