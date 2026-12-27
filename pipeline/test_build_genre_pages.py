"""Tests for build_genre_pages.py: python3 -m pytest pipeline/test_build_genre_pages.py"""
import json

from build_genre_pages import MIN_ARTISTS, build, pick_genres


def artists(genre, count, x, fame=100, **extra):
    return [{"id": f"{genre}{i}", "name": f"{genre} {i}", "g": genre, "f": "rock", "x": x + i / 100, "y": 0,
             "p": fame - i, "c": "SE", "t": "g", "b": 1980, **extra} for i in range(count)]


def test_pick_genres_skips_small_and_vague_ones_but_keeps_existing_pages():
    paged = {"doom": artists("doom", MIN_ARTISTS, 0), "small": artists("small", 20, 0),
             "gone": artists("gone", 3, 0), "poetry": artists("poetry", 90, 0)}
    assert pick_genres(paged, set()) == ["doom"]
    assert set(pick_genres(paged, {"small", "gone"})) == {"doom", "small"}


def test_build(tmp_path):
    (tmp_path / "public").mkdir()
    points = (artists("doom", 80, 0) + artists("sludge", 40, 1, fame=80) + artists("polka", 40, 500, fame=60)
              + artists("nopage", 40, 0))
    slugs = {f"s-{a['id']}": a["id"] for a in points if a["g"] != "nopage"}
    pages = build(tmp_path, points, slugs, today="2090-01-01")
    assert [p["name"] for p in pages] == ["doom", "sludge", "polka"]
    doom = pages[0]
    assert doom["total"] == 80 and len(doom["top"]) == 50
    assert doom["top"][0] == {"n": "doom 0", "s": "s-doom0", "t": "g", "c": "SE", "b": 1980}
    assert doom["related"][0] == "sludge"
    # Artists listed by country are not repeated from the main list.
    assert doom["places"][0]["artists"][0]["n"] == "doom 50"

    # A month later only the genre that changed gets a new date.
    points[80]["name"] = "Renamed"
    again = build(tmp_path, points, slugs, today="2090-02-01")
    assert [p["updated"] for p in again] == ["2090-01-01", "2090-02-01", "2090-01-01"]
    assert json.loads((tmp_path / "public" / "genres.json").read_text()) == again
    sitemap = (tmp_path / "public" / "sitemaps" / "genres.xml").read_text()
    assert "/genres</loc><lastmod>2090-02-01<" in sitemap
    assert "/genre/doom</loc><lastmod>2090-01-01<" in sitemap
