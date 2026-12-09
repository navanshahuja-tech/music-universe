"""Build the artist page list (/artist/<slug>) and its sitemaps.

Input: the ids of the artists that get a page, most popular first (one per line), and
web/public/map_points.json for their names. Output:
  web/public/artist_slugs.json   {slug: id}, in popularity order
  web/public/sitemap.xml         sitemap index: the main sitemap and the artist ones
  web/public/sitemaps/main.xml   home page and privacy page
  web/public/sitemaps/artists-N.xml  at most 50,000 artist URLs each

Slugs are stable: an artist keeps the slug it had in the previous artist_slugs.json, and
a new artist never takes a slug another artist already has. A name that clashes gets
-2, -3... by popularity.

Usage: python3 pipeline/build_artist_pages.py IDS_FILE [--web web]
IDS_FILE may hold full ids or unique id prefixes.
"""
from __future__ import annotations

import argparse
import json
import re
import unicodedata
from pathlib import Path
from xml.sax.saxutils import escape

SITE = "https://www.mymusicuniverse.com"
MAX_URLS = 50_000

# Letters that NFKD doesn't split into a base letter plus an accent.
SPECIAL = str.maketrans({
    "ø": "o", "Ø": "o", "æ": "ae", "Æ": "ae", "œ": "oe", "Œ": "oe", "ß": "ss", "ð": "d",
    "Ð": "d", "þ": "th", "Þ": "th", "ł": "l", "Ł": "l", "đ": "d", "Đ": "d", "ı": "i",
})


def slugify(name: str) -> str:
    """'Sigur Rós' -> 'sigur-ros', 'AC/DC' -> 'ac-dc', 'Simon & Garfunkel' -> 'simon-and-garfunkel'."""
    text = name.translate(SPECIAL).replace("&", " and ")
    folded = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "-", folded.lower()).strip("-")
    # Mostly Latin: keep the ASCII form. Other scripts ('坂本龍一', 'Кино') keep their
    # own letters; browsers and search engines handle such addresses fine.
    if len(slug.replace("-", "")) < len(re.sub(r"\W", "", text)) / 2:
        slug = re.sub(r"[\W_]+", "-", unicodedata.normalize("NFKC", text).lower()).strip("-")
    return slug[:80].strip("-")


def assign_slugs(ordered: list[tuple[str, str]], previous: dict[str, str]) -> dict[str, str]:
    """{slug: id} for (id, name) pairs in popularity order, keeping previous slugs."""
    kept_by_id = {artist_id: slug for slug, artist_id in previous.items()}
    wanted = {artist_id for artist_id, _ in ordered}
    taken = {slug for slug, artist_id in previous.items() if artist_id in wanted}
    # Slugs of artists that dropped out stay reserved, so an old link never points to
    # someone else.
    reserved = set(previous)
    result: dict[str, str] = {}
    for artist_id, name in ordered:
        slug = kept_by_id.get(artist_id)
        if slug is None:
            base = slugify(name) or f"artist-{artist_id[:8]}"
            slug, n = base, 1
            while slug in reserved or slug in taken:
                n += 1
                slug = f"{base}-{n}"
            taken.add(slug)
        result[slug] = artist_id
    return result


def urlset(urls: list[str]) -> str:
    body = "".join(f"  <url><loc>{escape(u)}</loc></url>\n" for u in urls)
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
            f"{body}</urlset>\n")


def write_outputs(web: Path, slugs: dict[str, str]) -> None:
    public = web / "public"
    (public / "artist_slugs.json").write_text(
        json.dumps(slugs, ensure_ascii=False, separators=(",", ":")) + "\n")
    sitemaps = public / "sitemaps"
    sitemaps.mkdir(exist_ok=True)
    for old in sitemaps.glob("artists-*.xml"):
        old.unlink()
    (sitemaps / "main.xml").write_text(urlset([f"{SITE}/", f"{SITE}/privacy.html"]))
    names = ["main.xml"]
    keys = list(slugs)
    for i in range(0, len(keys), MAX_URLS):
        name = f"artists-{i // MAX_URLS + 1}.xml"
        (sitemaps / name).write_text(urlset([f"{SITE}/artist/{s}" for s in keys[i:i + MAX_URLS]]))
        names.append(name)
    entries = "".join(f"  <sitemap><loc>{SITE}/sitemaps/{n}</loc></sitemap>\n" for n in names)
    (public / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"{entries}</sitemapindex>\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("ids_file", type=Path)
    parser.add_argument("--web", type=Path, default=Path(__file__).resolve().parent.parent / "web")
    args = parser.parse_args()

    points = json.loads((args.web / "public" / "map_points.json").read_text())
    by_id = {p["id"]: p["name"] for p in points}
    prefixes: dict[str, list[str]] = {}
    for artist_id in by_id:
        for n in (8, 10, 12):
            prefixes.setdefault(artist_id[:n], []).append(artist_id)
    ordered: list[tuple[str, str]] = []
    skipped = 0
    for line in args.ids_file.read_text().split():
        matches = [line] if line in by_id else prefixes.get(line, [])
        if len(matches) != 1:
            skipped += 1
            continue
        ordered.append((matches[0], by_id[matches[0]]))

    previous_path = args.web / "public" / "artist_slugs.json"
    previous = json.loads(previous_path.read_text()) if previous_path.exists() else {}
    slugs = assign_slugs(ordered, previous)
    write_outputs(args.web, slugs)
    print(f"{len(slugs)} artist pages ({skipped} ids skipped: not on the map or ambiguous)")


if __name__ == "__main__":
    main()
