"""Fill public.bands.city from Wikidata for artists MusicBrainz gives no city.

For each artist with a Wikidata id and no city (or a city that came from Wikidata
before), it asks the Wikidata Query Service where the group was formed (P740) or,
failing that, where the person was born (P19), and keeps the place only if it is a
human settlement (a town or a city, not a country or a state). When Wikidata links the
place to a MusicBrainz area (P982), that id goes in city_mbid and the city takes
MusicBrainz's name for that area (from the area dump, as in the monthly sync), so the
same city is spelled the same whichever source it came from: "New York", not "New York
City"; MusicBrainz uses local names, such as "Köln" and "Roma". Rows get city_source = 'wikidata'; the
sync leaves those alone until MusicBrainz has a city of its own.

    SUPABASE_DB_URL=... python pipeline/wikidata_cities.py [--dry-run] [--limit N]
"""

from __future__ import annotations

import argparse
import logging
import re
import shutil
import sys
import tempfile
import time
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from typing import Any, NamedTuple

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "pipeline"))

logger = logging.getLogger("wikidata_cities")

ENDPOINT = "https://query.wikidata.org/sparql"
# Wikidata asks automated clients for a descriptive User-Agent.
USER_AGENT = "artist-city-fill/1.0 (batch lookup of artists' home towns; python-requests)"
BATCH = 150
PAUSE = 1.0  # seconds between queries, to stay well inside the query service's limits
WRITE_BATCH = 2_000
QID = re.compile(r"^Q[1-9][0-9]*$")

# Formation place first (groups), then birthplace (people).
PROPERTIES = ("P740", "P19")

QUERY = """
SELECT ?artist ?prop ?place ?placeLabel ?mbArea WHERE {
  VALUES ?artist { %s }
  VALUES (?prop ?claim) { ("P740" wdt:P740) ("P19" wdt:P19) }
  ?artist ?claim ?place .
  ?place wdt:P31/wdt:P279* wd:Q486972 .
  OPTIONAL { ?place wdt:P982 ?mbArea . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
}
"""

SELECT_SQL = """
SELECT id, wikidata_id FROM public.bands
WHERE wikidata_id IS NOT NULL AND wikidata_id <> ''
  AND (city IS NULL OR city_source = 'wikidata')
ORDER BY popularity DESC NULLS LAST
"""
UPDATE_SQL = """
UPDATE public.bands AS b
SET city = v.city, city_mbid = v.city_mbid,
    city_source = CASE WHEN v.city IS NOT NULL THEN 'wikidata' END
FROM (VALUES %s) AS v(id, city, city_mbid)
WHERE b.id = v.id
  AND (b.city IS NULL OR b.city_source = 'wikidata')
  AND (b.city IS DISTINCT FROM v.city OR b.city_mbid IS DISTINCT FROM v.city_mbid)
"""


class Place(NamedTuple):
    name: str
    mbid: str
    qid: str
    prop: str


def _value(binding: Mapping[str, Any], key: str) -> str:
    cell = binding.get(key)
    return cell.get("value", "") if isinstance(cell, Mapping) else ""


def _qid(uri: str) -> str:
    return uri.rsplit("/", 1)[-1]


def pick_places(bindings: Iterable[Mapping[str, Any]]) -> dict[str, Place]:
    """Artist QID -> its home place, from SPARQL result bindings.

    The formation place beats the birthplace. Among several places for the same
    property, one linked to a MusicBrainz area wins, then the lowest QID (so the
    choice is stable). Places without an English (or multilingual) label are skipped:
    the label service then returns the bare QID.
    """
    best: dict[str, tuple[tuple[int, int, int], Place]] = {}
    for binding in bindings:
        artist = _qid(_value(binding, "artist"))
        prop = _value(binding, "prop")
        place_qid = _qid(_value(binding, "place"))
        name = _value(binding, "placeLabel").strip()
        mbid = _value(binding, "mbArea").strip()
        if not artist or prop not in PROPERTIES or not name or name == place_qid:
            continue
        key = (PROPERTIES.index(prop), 0 if mbid else 1, int(place_qid[1:]) if QID.match(place_qid) else 1 << 62)
        current = best.get(artist)
        if current is None or key < current[0]:
            best[artist] = (key, Place(name, mbid, place_qid, prop))
    return {artist: place for artist, (_, place) in best.items()}


def musicbrainz_name(place: Place, area_names: Mapping[str, str]) -> str:
    """MusicBrainz's name for the place when Wikidata links it to an area, else
    Wikidata's English name."""
    return area_names.get(place.mbid, place.name) if place.mbid else place.name


def query_places(session: Any, qids: Sequence[str], attempts: int = 4) -> dict[str, Place]:
    """Places for a batch of artist QIDs; halves the batch when the service times out."""
    values = " ".join(f"wd:{qid}" for qid in qids)
    for attempt in range(attempts):
        try:
            response = session.post(
                ENDPOINT,
                data={"query": QUERY % values},
                headers={"Accept": "application/sparql-results+json", "User-Agent": USER_AGENT},
                timeout=90,
            )
        except Exception as error:  # network hiccup
            logger.warning("Query failed (%s); retrying", error)
            time.sleep(5 * (attempt + 1))
            continue
        if response.status_code == 429:
            wait = int(response.headers.get("Retry-After", "30") or 30)
            logger.warning("Rate limited; waiting %ss", wait)
            time.sleep(wait)
            continue
        if response.status_code in (500, 502, 503, 504) and len(qids) > 10:
            half = len(qids) // 2
            return {**query_places(session, qids[:half]), **query_places(session, qids[half:])}
        if response.status_code >= 500:
            time.sleep(5 * (attempt + 1))
            continue
        response.raise_for_status()
        return pick_places(response.json().get("results", {}).get("bindings", []))
    raise RuntimeError(f"Wikidata query failed {attempts} times for {len(qids)} artists")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="Look up and count only; write nothing.")
    parser.add_argument("--areas", type=Path, help="A local MusicBrainz area.tar.xz instead of the latest.")
    parser.add_argument("--limit", type=int, help="Look up only the N most popular artists (for a test).")
    return parser.parse_args()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    args = parse_args()
    import psycopg2
    import requests
    from psycopg2.extras import execute_values

    from artist_area import read_area_names
    from sync_artists import DUMP_BASE, database_url, dump_session, latest_dump_name, write_summary
    from tag_sources import download

    work = Path(tempfile.mkdtemp(prefix="mu-wd-cities-"))
    if args.areas:
        areas_path = args.areas
    else:
        dump = dump_session()
        areas_path = download(dump, f"{DUMP_BASE}/{latest_dump_name(dump)}/area.tar.xz", work / "area.tar.xz")
    area_names = read_area_names(areas_path)
    shutil.rmtree(work, ignore_errors=True)
    logger.info("%s MusicBrainz area names read", f"{len(area_names):,}")

    connection = psycopg2.connect(database_url())
    try:
        with connection.cursor() as cursor:
            cursor.execute(SELECT_SQL)
            rows = [(artist_id, qid.strip()) for artist_id, qid in cursor.fetchall() if QID.match(qid.strip())]
        connection.commit()
        if args.limit:
            rows = rows[: args.limit]
        logger.info("%s artists to look up on Wikidata", f"{len(rows):,}")

        session = requests.Session()
        counts: Counter[str] = Counter()
        cities: Counter[str] = Counter()
        examples: list[str] = []
        renamed: set[str] = set()
        pending: list[tuple[str, str | None, str | None]] = []
        updated = 0

        def flush() -> None:
            nonlocal updated
            if pending and not args.dry_run:
                with connection.cursor() as cursor:
                    execute_values(cursor, UPDATE_SQL, pending, page_size=len(pending))
                    updated += cursor.rowcount
                connection.commit()
            pending.clear()

        for start in range(0, len(rows), BATCH):
            batch = rows[start : start + BATCH]
            try:
                places = query_places(session, [qid for _, qid in batch])
            except Exception as error:
                # Leave this batch as it is (no city is cleared) and carry on.
                logger.error("Skipping %s artists: %s", len(batch), error)
                counts["lookup failed"] += len(batch)
                continue
            for artist_id, qid in batch:
                place = places.get(qid)
                counts["looked up"] += 1
                if place is None:
                    counts["no town or city"] += 1
                    pending.append((artist_id, None, None))
                    continue
                counts["with a city"] += 1
                name = musicbrainz_name(place, area_names)
                counts["named as in MusicBrainz"] += name != place.name
                counts["formed in" if place.prop == "P740" else "born in"] += 1
                counts["linked to MusicBrainz"] += bool(place.mbid)
                cities[name] += 1
                if len(examples) < 15 and start % (BATCH * 20) == 0:
                    examples.append(f"{qid} → {name} ({'formed' if place.prop == 'P740' else 'born'})")
                if name != place.name and len(renamed) < 15:
                    renamed.add(f"{place.name} → {name}")
                pending.append((artist_id, name, place.mbid or None))
            if len(pending) >= WRITE_BATCH:
                flush()
            if (start // BATCH) % 20 == 0:
                logger.info("%s / %s looked up, %s with a city", counts["looked up"], len(rows), counts["with a city"])
            time.sleep(PAUSE)
        flush()

        found = counts["with a city"]
        lines = [
            f"{'Dry run, nothing written. ' if args.dry_run else ''}Source: Wikidata (formation place P740, else birthplace P19; towns and cities only).",
            "",
            "| | Artists |",
            "|---|---|",
            f"| Looked up (Wikidata id, no MusicBrainz city) | {counts['looked up']:,} |",
            f"| With a town or city | {found:,} ({found / max(counts['looked up'], 1):.1%}) |",
            f"| … where the group formed | {counts['formed in']:,} |",
            f"| … where the person was born | {counts['born in']:,} |",
            f"| … city linked to a MusicBrainz area | {counts['linked to MusicBrainz']:,} |",
            f"| … … named as in MusicBrainz (Wikidata's name differs) | {counts['named as in MusicBrainz']:,} |",
            f"| No town or city on Wikidata | {counts['no town or city']:,} |",
            f"| Lookups that failed (left as they were) | {counts['lookup failed']:,} |",
            f"| Rows updated | {updated:,} |",
            "",
            "Top cities: " + ", ".join(f"{name} ({n})" for name, n in cities.most_common(15)),
            "",
            "Examples: " + "; ".join(examples),
            "",
            "Renamed to MusicBrainz's name, e.g.: " + "; ".join(sorted(renamed)),
        ]
        write_summary("Wikidata cities", "\n".join(lines))
    finally:
        connection.close()


if __name__ == "__main__":
    main()
