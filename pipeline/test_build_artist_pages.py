"""Tests for build_artist_pages.py: python3 -m pytest pipeline/test_build_artist_pages.py"""
from build_artist_pages import assign_slugs, slugify


def test_slugify():
    assert slugify("Sigur Rós") == "sigur-ros"
    assert slugify("AC/DC") == "ac-dc"
    assert slugify("Simon & Garfunkel") == "simon-and-garfunkel"
    assert slugify("Mötley Crüe") == "motley-crue"
    assert slugify("Røyksopp") == "royksopp"
    assert slugify("坂本龍一") == "坂本龍一"
    assert slugify("Кино") == "кино"
    assert slugify("!!!") == ""


def test_clashes_go_by_popularity_and_empty_names_get_an_id():
    slugs = assign_slugs([("id-a", "Nirvana"), ("id-b", "Nirvana"), ("abcdef1234", "!!!")], {})
    assert slugs == {"nirvana": "id-a", "nirvana-2": "id-b", "artist-abcdef12": "abcdef1234"}


def test_slugs_stay_stable_and_old_ones_stay_reserved():
    previous = {"nirvana": "id-b", "nirvana-2": "id-a", "gone": "id-old"}
    slugs = assign_slugs([("id-a", "Nirvana"), ("id-b", "Nirvana"), ("id-new", "Gone")], previous)
    assert slugs == {"nirvana-2": "id-a", "nirvana": "id-b", "gone-2": "id-new"}
