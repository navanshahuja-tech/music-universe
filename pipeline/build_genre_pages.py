"""Data for the genre pages (/genres and /genre/<slug>): web/public/genres.json, and
their sitemap, web/public/sitemaps/genres.xml.

build_artist_pages.py runs this each month, after the artist pages. To run it alone:
  python3 pipeline/build_genre_pages.py

A genre's artists are those whose main genre it is, as with the genre filter on the map,
and only artists with a page of their own are listed. The genres are the COUNT best known.
Once a genre has a page it keeps it while enough artists remain, so links don't break.
"""
from __future__ import annotations

import json
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

import numpy as np

COUNT = 100
MIN_ARTISTS = 30  # for a new page
KEEP_ARTISTS = 15  # for a page that exists
TOP = 50
NEWER = 10
COUNTRIES = 3
PER_COUNTRY = 8
RELATED = 6

# Main genres that are not a style of music, or say too little about the sound.
NOT_GENRES = {
    "comedy", "contemporary", "dance", "experimental", "folk / world / country", "instrumental",
    "medieval", "metal/rock", "modern", "musical", "poetry", "renaissance", "romantic", "score",
    "soundtrack", "spoken word", "stage screen", "string quartet", "symphony", "vocal",
}

# Written with capitals, or under another title on Wikipedia.
LABELS = {
    "britpop": "Britpop", "celtic": "Celtic", "chicago blues": "Chicago blues",
    "contemporary christian": "contemporary Christian", "contemporary r&b": "contemporary R&B",
    "idm": "IDM", "indian classical": "Indian classical", "j-pop": "J-pop", "j-rock": "J-rock",
    "k-pop": "K-pop", "latin": "Latin", "latin pop": "Latin pop", "mpb": "MPB",
    "persian pop": "Persian pop", "r&b": "R&B", "uk garage": "UK garage",
}
WIKIPEDIA = {
    "contemporary christian": "Contemporary Christian music", "idm": "Intelligent dance music",
    "mpb": "Música popular brasileira", "r&b": "Rhythm and blues", "electro": "Electro (music)",
    "metal": "Heavy metal music",
}


def pick_genres(paged: dict[str, list[dict]], previous: set[str]) -> list[str]:
    """The genres that get a page, best known first."""
    fame = {g: sum(a.get("p") or 0 for a in artists[:TOP]) for g, artists in paged.items()}
    allowed = [g for g in sorted(fame, key=lambda g: (-fame[g], g)) if g not in NOT_GENRES]
    kept = {g for g in allowed if g in previous and len(paged[g]) >= KEEP_ARTISTS}
    for genre in allowed:
        if len(kept) >= COUNT:
            break
        if len(paged[genre]) >= MIN_ARTISTS:
            kept.add(genre)
    return [g for g in allowed if g in kept]


def related_genres(genres: list[str], by_genre: dict[str, list[dict]], sample: int = 60) -> dict[str, list[str]]:
    """The genres whose artists sit closest on the map: those most over-represented among
    the 40 nearest artists of other genres, around each of a genre's best-known artists."""
    if len(genres) < 2:
        return {g: [] for g in genres}
    points = np.array([(a["x"], a["y"]) for g in genres for a in by_genre[g]], dtype=np.float32)
    owner = np.array([i for i, g in enumerate(genres) for _ in by_genre[g]])
    sizes = np.bincount(owner, minlength=len(genres))
    result = {}
    for i, genre in enumerate(genres):
        others = np.flatnonzero(owner != i)
        near = min(40, len(others))
        counts = np.zeros(len(genres))
        for artist in by_genre[genre][:sample]:
            distance = ((points[others] - (artist["x"], artist["y"])) ** 2).sum(axis=1)
            nearest = others[np.argpartition(distance, near - 1)[:near]]
            counts += np.bincount(owner[nearest], minlength=len(genres))
        # Dividing by the square root of the size keeps rock from being next to everything.
        score = counts / np.sqrt(sizes)
        result[genre] = [genres[j] for j in np.argsort(-score, kind="stable")[:RELATED]
                         if counts[j] >= 0.04 * counts.sum()]
    return result


def build(web: Path, points: list[dict], slugs: dict[str, str], today: str | None = None) -> dict:
    """Writes genres.json and the sitemap; returns what genres.json holds."""
    from build_artist_pages import SITE, slugify, urlset

    today = today or date.today().isoformat()
    public = web / "public"
    path = public / "genres.json"
    before = {g["name"]: g for g in json.loads(path.read_text(encoding="utf-8"))} if path.exists() else {}
    aliases_path = public / "map_aliases.json"
    aliases = json.loads(aliases_path.read_text(encoding="utf-8")) if aliases_path.exists() else {}
    slug_by_id = {artist_id: slug for slug, artist_id in slugs.items()}

    everyone: dict[str, list[dict]] = defaultdict(list)
    for artist in sorted(points, key=lambda a: -(a.get("p") or 0)):
        if artist.get("g"):
            everyone[artist["g"]].append(artist)
    paged = {g: [a for a in artists if a["id"] in slug_by_id] for g, artists in everyone.items()}
    genres = pick_genres(paged, set(before))
    related = related_genres(genres, everyone)

    def year(artist: dict) -> int:
        """The year formed or born. Some solo projects give the year they started as the
        birth year, so an unlikely one is left out."""
        begin = artist.get("b") or 0
        return 0 if artist.get("t") == "p" and begin > int(today[:4]) - 15 else begin

    def entry(artist: dict) -> dict:
        row = {"n": artist["name"], "s": slug_by_id[artist["id"]], "t": artist.get("t"),
               "c": artist.get("c"), "b": year(artist), "e": (aliases.get(artist["id"]) or [None])[0]}
        return {key: value for key, value in row.items() if value}

    result = []
    for genre in genres:
        artists = paged[genre]
        shown = {a["id"] for a in artists[:TOP]}
        newer = [a for a in artists[TOP:]
                 if year(a) >= (1990 if a.get("t") == "p" else 2010)][:NEWER]
        shown |= {a["id"] for a in newer}
        countries = Counter(a["c"] for a in everyone[genre] if a.get("c"))
        places = []
        for country, _ in countries.most_common(COUNTRIES):
            locals_ = [a for a in artists if a.get("c") == country and a["id"] not in shown][:PER_COUNTRY]
            if len(locals_) >= 3:
                places.append({"c": country, "artists": [entry(a) for a in locals_]})
        page = {
            "name": genre,
            "slug": slugify(genre),
            "label": LABELS.get(genre, genre),
            "family": Counter(a.get("f") for a in artists).most_common(1)[0][0],
            "total": len(everyone[genre]),
            "countries": [[c, n] for c, n in countries.most_common(5)],
            "top": [entry(a) for a in artists[:TOP]],
            "newer": [entry(a) for a in newer],
            "places": places,
            "related": related[genre],
        }
        if genre in WIKIPEDIA:
            page["wiki"] = WIKIPEDIA[genre]
        old = before.get(genre)
        same = old is not None and {k: v for k, v in old.items() if k != "updated"} == page
        page["updated"] = old["updated"] if same else today
        result.append(page)

    path.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    newest = max((page["updated"] for page in result), default=today)
    urls = [(f"{SITE}/genres", newest)] + [(f"{SITE}/genre/{page['slug']}", page["updated"]) for page in result]
    (public / "sitemaps").mkdir(exist_ok=True)
    (public / "sitemaps" / "genres.xml").write_text(urlset(urls), encoding="utf-8")
    return result


if __name__ == "__main__":
    from build_artist_pages import write_index

    WEB = Path(__file__).resolve().parent.parent / "web"
    pages = build(WEB, json.loads((WEB / "public" / "map_points.json").read_text(encoding="utf-8")),
                  json.loads((WEB / "public" / "artist_slugs.json").read_text(encoding="utf-8")))
    write_index(WEB)
    print(f"{len(pages)} genre pages")
