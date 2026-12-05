"""Link mapped artists to their English Wikipedia article.

1. Reads the ids of the mapped artists from web/public/map_points.json.
2. Streams the MusicBrainz artist dump once and keeps each mapped artist's
   Wikidata Q-id (the dump's ``wikidata`` URL relation). Among the 20,000 most
   popular, artists the dump has no link for are looked up on the Wikidata Query
   Service by their MusicBrainz artist id (property P434), 200 per query.
3. Looks up the English Wikipedia title for those Q-ids with Wikidata's
   ``wbgetentities`` API, 50 ids per request, about one request a second.
4. Writes output/wiki_links.csv (id, wikidata_id, wiki_title).
5. With --upload, writes the two columns into public.bands in one transaction.

Re-run monthly to pick up new articles and renames.
"""

from __future__ import annotations

import argparse
import csv
import http.client
import json
import logging
import os
import tarfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Iterator

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger(__name__)

USER_AGENT = "MusicUniverse/1.0 (https://www.mymusicuniverse.com)"
WIKIDATA_API = "https://www.wikidata.org/w/api.php"
WDQS_API = "https://query.wikidata.org/sparql"
WDQS_BATCH_SIZE = 200
WDQS_TOP_N = 20_000
BATCH_SIZE = 50
REQUEST_INTERVAL = 1.0
TOP_N = 10_000


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dump", type=Path, default=Path("data/artist.tar.xz"), help="MusicBrainz artist dump")
    parser.add_argument("--points", type=Path, default=Path("web/public/map_points.json"), help="Mapped artists")
    parser.add_argument("--output", type=Path, default=Path("output/wiki_links.csv"))
    parser.add_argument(
        "--skip-dump",
        action="store_true",
        help="Reuse the Q-ids already in --output instead of reading the dump again",
    )
    parser.add_argument(
        "--no-wdqs",
        action="store_true",
        help="Don't look up artists the dump has no Wikidata link for",
    )
    parser.add_argument("--upload", action="store_true", help="Write the links into public.bands")
    parser.add_argument(
        "--from-csv",
        action="store_true",
        help="Skip all lookups and use the finished --output CSV as is (with --upload)",
    )
    return parser.parse_args()


def load_mapped_ids(points_path: Path) -> list[str]:
    """Mapped artist ids, most popular first."""
    points = json.loads(points_path.read_text())
    points.sort(key=lambda point: point.get("p", 0), reverse=True)
    return [point["id"] for point in points]


def stream_artists(dump_path: Path) -> Iterator[dict]:
    with tarfile.open(dump_path, mode="r|xz") as archive:
        for member in archive:
            if member.name.lstrip("./") != "mbdump/artist" or not member.isfile():
                continue
            stream = archive.extractfile(member)
            if stream is None:
                raise OSError(f"Could not read {member.name!r}")
            with stream:
                for line in stream:
                    try:
                        artist = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(artist, dict):
                        yield artist
            return
    raise FileNotFoundError(f"mbdump/artist not found in {dump_path}")


def wikidata_id(artist: dict) -> str | None:
    for relation in artist.get("relations") or []:
        if relation.get("type") != "wikidata":
            continue
        resource = ((relation.get("url") or {}).get("resource") or "").rstrip("/")
        qid = resource.rsplit("/", 1)[-1]
        if qid.startswith("Q") and qid[1:].isdigit():
            return qid
    return None


def read_qids_from_dump(dump_path: Path, mapped: set[str]) -> dict[str, str]:
    qids: dict[str, str] = {}
    seen = 0
    for artist in stream_artists(dump_path):
        seen += 1
        if seen % 250_000 == 0:
            logger.info("Read %d artists, %d mapped artists with Wikidata so far", seen, len(qids))
        artist_id = artist.get("id")
        if artist_id in mapped:
            qid = wikidata_id(artist)
            if qid:
                qids[artist_id] = qid
    logger.info("Dump: %d artists read, %d of %d mapped artists have a Wikidata id", seen, len(qids), len(mapped))
    return qids


def read_qids_from_csv(output_path: Path) -> dict[str, str]:
    with output_path.open(newline="") as handle:
        return {row["id"]: row["wikidata_id"] for row in csv.DictReader(handle) if row["wikidata_id"]}


def fetch_json(params: dict[str, str], endpoint: str = WIKIDATA_API, post: bool = False) -> dict:
    encoded = urllib.parse.urlencode(params)
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if post:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
        request = urllib.request.Request(endpoint, data=encoded.encode(), headers=headers)
    else:
        request = urllib.request.Request(f"{endpoint}?{encoded}", headers=headers)
    delay = 5.0
    for attempt in range(6):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == 5:
                raise
            retry_after = error.headers.get("Retry-After")
            wait = float(retry_after) if retry_after and retry_after.isdigit() else delay
        # Any network failure, including read timeouts (socket.timeout is not a
        # TimeoutError before Python 3.10) and connections cut mid-response.
        except (OSError, http.client.HTTPException):
            if attempt == 5:
                raise
            wait = delay
        logger.warning("Wikidata request failed, retrying in %.0fs", wait)
        time.sleep(wait)
        delay *= 2
    raise RuntimeError("unreachable")


def fetch_qids_by_mbid(artist_ids: list[str]) -> dict[str, str]:
    """Map MusicBrainz artist id -> Q-id via Wikidata's P434 (MusicBrainz artist ID)."""
    qids: dict[str, str] = {}
    batches = range(0, len(artist_ids), WDQS_BATCH_SIZE)
    for number, start in enumerate(batches, 1):
        batch = artist_ids[start : start + WDQS_BATCH_SIZE]
        started = time.monotonic()
        values = " ".join(f'"{artist_id}"' for artist_id in batch if artist_id.replace("-", "").isalnum())
        query = f"SELECT ?mbid ?item WHERE {{ VALUES ?mbid {{ {values} }} ?item wdt:P434 ?mbid . }}"
        data = fetch_json({"query": query, "format": "json"}, endpoint=WDQS_API, post=True)
        for binding in data.get("results", {}).get("bindings", []):
            qid = binding["item"]["value"].rsplit("/", 1)[-1]
            # One artist can (rarely) be on several items; keep the oldest (lowest) Q-id.
            current = qids.get(binding["mbid"]["value"])
            if current is None or int(qid[1:]) < int(current[1:]):
                qids[binding["mbid"]["value"]] = qid
        if number % 25 == 0 or number == len(batches):
            logger.info("Query service: %d/%d batches, %d more Wikidata ids", number, len(batches), len(qids))
        elapsed = time.monotonic() - started
        if elapsed < REQUEST_INTERVAL:
            time.sleep(REQUEST_INTERVAL - elapsed)
    return qids


def fetch_titles(qids: list[str]) -> dict[str, str]:
    """Map Q-id -> English Wikipedia title (only for items that have one)."""
    titles: dict[str, str] = {}
    unique = sorted(set(qids))
    batches = range(0, len(unique), BATCH_SIZE)
    for number, start in enumerate(batches, 1):
        batch = unique[start : start + BATCH_SIZE]
        started = time.monotonic()
        for _ in range(10):
            data = fetch_json(
                {
                    "action": "wbgetentities",
                    "ids": "|".join(batch),
                    "props": "sitelinks",
                    "sitefilter": "enwiki",
                    "format": "json",
                    "maxlag": "5",
                }
            )
            if data.get("error", {}).get("code") != "maxlag":
                break
            logger.warning("Wikidata is lagged, waiting 10s")
            time.sleep(10)
        if "error" in data:
            raise RuntimeError(f"Wikidata error: {data['error']}")
        for qid, entity in (data.get("entities") or {}).items():
            # Results are keyed by the requested id, even when Wikidata redirects it.
            title = ((entity.get("sitelinks") or {}).get("enwiki") or {}).get("title")
            if title:
                titles[qid] = title
        if number % 50 == 0 or number == len(batches):
            logger.info("Wikidata: %d/%d batches, %d titles", number, len(batches), len(titles))
        elapsed = time.monotonic() - started
        if elapsed < REQUEST_INTERVAL:
            time.sleep(REQUEST_INTERVAL - elapsed)
    return titles


def write_csv(output_path: Path, rows: list[tuple[str, str, str]]) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(("id", "wikidata_id", "wiki_title"))
        writer.writerows(rows)


def upload(rows: list[tuple[str, str, str]]) -> None:
    import psycopg
    from dotenv import load_dotenv

    load_dotenv()
    database_url = os.environ.get("SUPABASE_DB_URL")
    if not database_url:
        raise SystemExit("SUPABASE_DB_URL is missing from the environment or .env")
    with psycopg.connect(database_url) as connection, connection.cursor() as cursor:
        cursor.execute("CREATE TEMP TABLE wiki_staging (id text PRIMARY KEY, wikidata_id text, wiki_title text) ON COMMIT DROP")
        with cursor.copy("COPY wiki_staging (id, wikidata_id, wiki_title) FROM STDIN") as copy:
            for artist_id, qid, title in rows:
                copy.write_row((artist_id, qid or None, title or None))
        cursor.execute(
            """
            UPDATE public.bands AS b
            SET wikidata_id = s.wikidata_id, wiki_title = s.wiki_title
            FROM wiki_staging AS s
            WHERE s.id = b.id
              AND (b.wikidata_id IS DISTINCT FROM s.wikidata_id OR b.wiki_title IS DISTINCT FROM s.wiki_title)
            """
        )
        logger.info("Updated %d rows in public.bands", cursor.rowcount)
        cursor.execute(
            """
            UPDATE public.bands AS b SET wikidata_id = NULL, wiki_title = NULL
            WHERE (b.wikidata_id IS NOT NULL OR b.wiki_title IS NOT NULL)
              AND NOT EXISTS (SELECT 1 FROM wiki_staging s WHERE s.id = b.id)
            """
        )
        if cursor.rowcount:
            logger.info("Cleared stale links on %d rows", cursor.rowcount)


def main() -> None:
    args = parse_args()
    mapped_ids = load_mapped_ids(args.points)
    logger.info("%d mapped artists", len(mapped_ids))

    if args.from_csv:
        with args.output.open(newline="") as handle:
            by_id = {row["id"]: row for row in csv.DictReader(handle)}
        rows = [
            (artist_id, by_id[artist_id]["wikidata_id"], by_id[artist_id]["wiki_title"])
            for artist_id in mapped_ids
            if artist_id in by_id
        ]
        logger.info("Read %d rows from %s", len(rows), args.output)
        if args.upload:
            upload(rows)
        return

    if args.skip_dump:
        qids = read_qids_from_csv(args.output)
    else:
        qids = read_qids_from_dump(args.dump, set(mapped_ids))
    if not args.no_wdqs:
        # The query service is slow (~5 s a query) and finds few links further down.
        missing = [artist_id for artist_id in mapped_ids[:WDQS_TOP_N] if artist_id not in qids]
        logger.info("Looking up %d artists without a dump link on the query service", len(missing))
        qids.update(fetch_qids_by_mbid(missing))
    # Save the ids now, so an interrupted title lookup can resume with --skip-dump --no-wdqs.
    write_csv(args.output, [(artist_id, qids.get(artist_id, ""), "") for artist_id in mapped_ids])

    titles = fetch_titles(list(qids.values()))
    rows = [
        (artist_id, qids.get(artist_id, ""), titles.get(qids.get(artist_id, ""), ""))
        for artist_id in mapped_ids
    ]
    write_csv(args.output, rows)

    def coverage(subset: list[tuple[str, str, str]]) -> str:
        with_title = sum(1 for row in subset if row[2])
        return f"{with_title}/{len(subset)} ({with_title / max(len(subset), 1):.1%})"

    logger.info("Wikipedia coverage, all mapped artists: %s", coverage(rows))
    logger.info("Wikipedia coverage, top %d: %s", TOP_N, coverage(rows[:TOP_N]))

    if args.upload:
        upload(rows)


if __name__ == "__main__":
    main()
