"""Fill public.bands.city and city_mbid for the artists already in the database.

A one-off (or occasional) catch-up for the city columns, without rebuilding the map:
it reads the latest MusicBrainz artist dump (or ``--input``), picks each artist's
home city as the monthly sync does (artist_area.extract_city), and updates only
those two columns. Rows whose city is unchanged are not written. The monthly sync
keeps them up to date after this.

    SUPABASE_DB_URL=... python pipeline/backfill_cities.py [--input artist.tar.xz] [--dry-run]
"""

from __future__ import annotations

import argparse
import logging
import shutil
import sys
import tempfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "pipeline"))

from artist_area import extract_city, read_area_types  # noqa: E402
from build_musicbrainz_map import stream_dump  # noqa: E402
from sync_artists import DUMP_BASE, database_url, dump_session, latest_dump_name, write_summary  # noqa: E402
from tag_sources import download  # noqa: E402

logger = logging.getLogger("backfill_cities")

BATCH = 5_000
UPDATE_SQL = """
UPDATE public.bands AS b
SET city = v.city, city_mbid = v.city_mbid,
    city_source = CASE WHEN v.city IS NOT NULL THEN 'musicbrainz' END
FROM (VALUES %s) AS v(id, city, city_mbid)
WHERE b.id = v.id
  -- A city from Wikidata (pipeline/wikidata_cities.py) stays until MusicBrainz has one.
  AND NOT (v.city IS NULL AND b.city_source IS NOT DISTINCT FROM 'wikidata')
  AND (b.city IS DISTINCT FROM v.city OR b.city_mbid IS DISTINCT FROM v.city_mbid)
"""


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", type=Path, help="A local artist.tar.xz instead of the latest dump.")
    parser.add_argument("--areas", type=Path, help="A local area.tar.xz instead of the latest dump.")
    parser.add_argument("--dry-run", action="store_true", help="Count only; write nothing.")
    return parser.parse_args()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    args = parse_args()
    import psycopg2
    from psycopg2.extras import execute_values

    connection = psycopg2.connect(database_url())
    work = Path(tempfile.mkdtemp(prefix="mu-cities-"))
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT id FROM public.bands")
            ids = {row[0] for row in cursor.fetchall()}
        connection.commit()
        logger.info("%s artists in public.bands", f"{len(ids):,}")

        session = dump_session() if not (args.input and args.areas) else None
        latest = latest_dump_name(session) if session is not None else ""
        if args.input:
            dump_name, dump_path = args.input.name, args.input
        else:
            dump_name = latest
            dump_path = download(session, f"{DUMP_BASE}/{dump_name}/artist.tar.xz", work / "artist.tar.xz")
        # The artist dump leaves area types out (null); the area dump has them.
        areas_path = args.areas or download(session, f"{DUMP_BASE}/{latest}/area.tar.xz", work / "area.tar.xz")
        area_types = read_area_types(areas_path)
        logger.info("%s area types read", f"{len(area_types):,}")

        counts: Counter[str] = Counter()
        found: set[str] = set()
        batch: list[tuple[str, str | None, str | None]] = []
        updated = 0

        def flush() -> None:
            nonlocal updated
            if not args.dry_run:
                with connection.cursor() as cursor:
                    execute_values(cursor, UPDATE_SQL, batch, page_size=len(batch))
                    updated += cursor.rowcount
                connection.commit()
            batch.clear()

        for artist in stream_dump(dump_path):
            artist_id = artist.get("id")
            if artist_id not in ids:
                continue
            found.add(artist_id)
            if artist.get("begin-area") or artist.get("area"):
                counts["with an area"] += 1
            city = extract_city(artist, area_types)
            counts["with city" if city.name else "without city"] += 1
            if city.name:
                counts["from begin area" if city.mbid == (artist.get("begin-area") or {}).get("id") else "from area"] += 1
            batch.append((artist_id, city.name or None, city.mbid or None))
            if len(batch) >= BATCH:
                flush()
        if batch:
            flush()

        missing = len(ids) - len(found)
        with_city = counts["with city"]
        lines = [
            f"Dump: `{dump_name}`{' (dry run, nothing written)' if args.dry_run else ''}",
            "",
            "| | Artists |",
            "|---|---|",
            f"| In public.bands | {len(ids):,} |",
            f"| Found in the dump | {len(found):,} |",
            f"| … with a begin area or area | {counts['with an area']:,} |",
            f"| With a city | {with_city:,} ({with_city / max(len(found), 1):.1%}) |",
            f"| … from the begin area (birth / formed) | {counts['from begin area']:,} |",
            f"| … from the area (based in) | {counts['from area']:,} |",
            f"| Without a city | {counts['without city']:,} |",
            f"| Not in the dump (merged or deleted in MusicBrainz) | {missing:,} |",
            f"| Rows updated | {updated:,} |",
            "",
            f"{len(area_types):,} area types read from the area dump.",
        ]
        write_summary("City backfill", "\n".join(lines))
    finally:
        connection.close()
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
