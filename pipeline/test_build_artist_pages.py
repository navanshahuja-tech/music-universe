"""Tests for build_artist_pages.py: python3 -m pytest pipeline/test_build_artist_pages.py"""
from build_artist_pages import assign_slugs, retired_slugs, slugify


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


def test_a_retired_slug_is_never_reused_and_comes_back_with_its_artist():
    first = assign_slugs([("id-a", "Cobra")], {})
    second = assign_slugs([("id-b", "Asp")], first)
    known = {**retired_slugs(first, second), **second}
    third = assign_slugs([("id-c", "Cobra")], known)
    assert third == {"cobra-2": "id-c"}
    known = {**retired_slugs(known, third), **third}
    assert assign_slugs([("id-a", "Cobra"), ("id-c", "Cobra")], known) == {"cobra": "id-a", "cobra-2": "id-c"}


def _points():
    return [
        {"id": "id-low", "name": "Low", "p": 5},
        {"id": "id-top", "name": "Top", "p": 50},
        {"id": "id-mid", "name": "Mid", "p": 20},
        {"id": "id-nowiki", "name": "No Wiki", "p": 99},
    ]


def _csv(tmp_path, rows):
    path = tmp_path / "wiki_links.csv"
    path.write_text("id,wikidata_id,wiki_title\n" + "".join(f"{i},Q1,{t}\n" for i, t in rows))
    return path


def test_from_sync_picks_on_map_wiki_artists_by_popularity(tmp_path):
    from build_artist_pages import select_from_sync
    wiki = _csv(tmp_path, [("id-low", "Low"), ("id-top", "Top"), ("id-mid", "Mid"), ("id-nowiki", ""), ("id-offmap", "Gone")])
    assert select_from_sync(_points(), wiki, {}) == [("id-top", "Top"), ("id-mid", "Mid"), ("id-low", "Low")]


def test_from_sync_keeps_last_month_when_the_lookup_failed(tmp_path):
    from build_artist_pages import select_from_sync
    previous = {"mid": "id-mid", "gone": "id-offmap"}
    assert select_from_sync(_points(), tmp_path / "missing.csv", previous) == [("id-mid", "Mid")]
    assert select_from_sync(_points(), _csv(tmp_path, []), previous) == [("id-mid", "Mid")]


def test_an_artist_that_left_the_map_loses_its_page_but_not_its_slug():
    previous = {"top": "id-top", "gone": "id-offmap"}
    slugs = assign_slugs([("id-top", "Top"), ("id-new", "Gone")], previous)
    assert slugs == {"top": "id-top", "gone-2": "id-new"}


def test_sitemap_dates(tmp_path):
    from build_artist_pages import PAGES_CHANGED, SITE, write_outputs

    sitemaps = tmp_path / "public" / "sitemaps"
    sitemaps.mkdir(parents=True)
    (sitemaps / "artists-1.xml").write_text(
        f"<url><loc>{SITE}/artist/old</loc></url>\n"
        f"<url><loc>{SITE}/artist/later</loc><lastmod>2090-01-02</lastmod></url>\n")

    slugs = {"old": "1", "later": "2", "new": "3"}
    for today in ("2090-03-04", "2090-05-06"):  # A second run changes nothing.
        write_outputs(tmp_path, slugs, today=today)
        text = (sitemaps / "artists-1.xml").read_text()
        assert f"/artist/old</loc><lastmod>{PAGES_CHANGED}</lastmod>" in text
        assert "/artist/later</loc><lastmod>2090-01-02</lastmod>" in text
        assert "/artist/new</loc><lastmod>2090-03-04</lastmod>" in text
    index = (tmp_path / "public" / "sitemap.xml").read_text()
    assert "/sitemaps/artists-1.xml</loc><lastmod>2090-03-04</lastmod>" in index
    assert "/sitemaps/main.xml</loc></sitemap>" in index
