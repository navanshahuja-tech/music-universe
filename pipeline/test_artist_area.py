"""Tests for artist_area.py (the artist's home city from MusicBrainz areas)."""

from __future__ import annotations

import io
import json
import sys
import tarfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from artist_area import NO_CITY, City, compact_area, extract_city, read_area_types  # noqa: E402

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


# As in the real artist dump: areas carry an id and name, but their type is null.
UNTYPED_LIVERPOOL = {"id": "liverpool-id", "name": "Liverpool", "type": None, "type-id": None}
UNTYPED_ENGLAND = {"id": "england-id", "name": "England", "type": None}
TYPES = {"liverpool-id": "City", "england-id": "Subdivision"}


def test_untyped_areas_take_their_type_from_the_area_table():
    assert extract_city({"begin-area": UNTYPED_LIVERPOOL}) == NO_CITY
    assert extract_city({"begin-area": UNTYPED_LIVERPOOL}, TYPES) == City("Liverpool", "liverpool-id")
    assert extract_city({"begin-area": UNTYPED_ENGLAND, "area": UNTYPED_LIVERPOOL}, TYPES).name == "Liverpool"
    assert extract_city({"begin-area": UNTYPED_ENGLAND}, TYPES) == NO_CITY


def test_read_area_types_from_an_area_dump(tmp_path):
    lines = [
        {"id": "liverpool-id", "name": "Liverpool", "type": "City"},
        {"id": "uk-id", "name": "United Kingdom", "type": "Country"},
        {"id": "nowhere-id", "name": "Nowhere", "type": None},
    ]
    payload = b"".join(json.dumps(line).encode() + b"\n" for line in lines) + b"not json\n"
    path = tmp_path / "area.tar.xz"
    with tarfile.open(path, "w:xz") as archive:
        info = tarfile.TarInfo("mbdump/area")
        info.size = len(payload)
        archive.addfile(info, io.BytesIO(payload))
    assert read_area_types(path) == {"liverpool-id": "City", "uk-id": "Country"}


def test_read_area_names(tmp_path):
    from artist_area import read_area_names

    payload = b'{"id": "koln-id", "name": "K\\u00f6ln", "type": "City"}\n{"id": "x", "name": " "}\n'
    path = tmp_path / "area.tar.xz"
    with tarfile.open(path, "w:xz") as archive:
        info = tarfile.TarInfo("mbdump/area")
        info.size = len(payload)
        archive.addfile(info, io.BytesIO(payload))
    assert read_area_names(path) == {"koln-id": "Köln"}
