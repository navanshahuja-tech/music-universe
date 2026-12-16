"""Monthly artist sync from the latest MusicBrainz JSON dump.

The map is the top ``--map-size`` artists (default 155,000) that have at least
``--min-music-tags`` music tags (default 3), most popular first. Tags come from:

* the artist's own MusicBrainz tags and genres;
* the tags and genres of their albums (MusicBrainz release groups);
* the genres and styles of their Discogs master releases (CC0 dump), through the
  artist's Discogs link (pipeline/tag_sources.py).

Artists without enough music tags are left out, of the map and of the database.

It reuses build_musicbrainz_map.py, so ranking (spam-resistant popularity),
non-artist filters, genre families, the UMAP layout and the file formats are the
ones the site already uses:

1. Download the latest artist and release-group dumps and the Discogs masters dump.
2. Select the map's artists, with their extra tags.
3. Lay them out like build_musicbrainz_map.py (UMAP on exact neighbours) and find
   each artist's similar artists.
4. Write web/public/map_points.json and map_points_sphere.json,
   output/bands_sync.csv.gz and pipeline/last_sync.json, with quality numbers for
   the run summary.
5. Upsert into public.bands (``--upload-from`` does only this step; the monthly
   workflow runs it after the map PR is merged, so database and site match).

Local test without downloading or writing anything real:

    python pipeline/sync_artists.py --input artist.tar.xz --no-extra-tags \
        --limit 2000 --map-size 500 --dry-run
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import gc
import gzip
import heapq
import json
import logging
import os
import shutil
import sys
import tempfile
import time
from collections import Counter
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any, Mapping, NamedTuple
from xml.etree import ElementTree

import numpy as np
import orjson
import requests
import umap
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from tag_sources import (
    DiscogsStyles,
    ExtraTags,
    album_tags,
    discogs_ids,
    discogs_styles,
    download,
    enrich,
    latest_discogs_masters,
    load_discogs_styles,
    read_discogs_masters,
    save_discogs_styles,
)

from artist_area import NO_TYPES, read_area_types
from artist_filters import is_hate_music, is_non_artist, normalize_tag
from build_musicbrainz_map import (
    CSV_COLUMNS,
    MIN_POINT_DISTANCE,
    MIN_TAG_ARTISTS,
    UMAP_MIN_DIST,
    UMAP_NEIGHBORS,
    UMAP_SPREAD,
    ArtistRecord,
    apply_frame,
    build_sphere_map,
    coordinate_frame,
    exact_cosine_knn,
    extract_artist,
    fit_feature_model,
    genre_family,
    map_point,
    metadata_row,
    primary_genre,
    separate_points,
    similar_artists,
    stream_dump,
    tag_family,
    unique_rows,
)

logger = logging.getLogger("sync_artists")

DUMP_BASE = "https://data.metabrainz.org/pub/musicbrainz/data/json-dumps"
USER_AGENT = "MyMusicUniverse-sync/1.0 (+https://www.mymusicuniverse.com)"
DOWNLOAD_CHUNK = 8 * 1024 * 1024
UPSERT_BATCH = 5_000
LOG_EVERY = 25_000
# A run must find at least this share of the artists it can expect, or nothing is
# written: the previous run's map size (pipeline/last_sync.json) when there is one,
# otherwise --map-size.
MIN_FILL = 0.9
# An upload must keep at least this share of the map artists now in the database.
MIN_TIER1_KEPT = 0.9
# The ``tier`` column stays for the database: 1 is on the map; 2 marks starred
# artists that dropped off the map (kept because favourites reference them).
# city / city_mbid: the artist's home city from MusicBrainz (artist_area.extract_city),
# empty when only a country or less is known.
SYNC_COLUMNS = (*CSV_COLUMNS, "tier", "family", "city", "city_mbid")
# Cloudflare Pages serves files up to 25 MiB.
MAX_MAP_FILE_BYTES = 25 * 1024 * 1024
# Artists sharing an exact music-tag profile with at least this many others form a
# clump on the map (reported, see map_quality).
CLUMP = 20
# Map neighbours checked per artist for the quality numbers.
QUALITY_NEIGHBOURS = 10
PUBLIC_DIR = ROOT / "web" / "public"
LAST_SYNC = ROOT / "pipeline" / "last_sync.json"


# --- 1. Dump -------------------------------------------------------------------------


def dump_session() -> requests.Session:
    session = requests.Session()
    session.headers["User-Agent"] = USER_AGENT
    return session


def latest_dump_name(session: requests.Session) -> str:
    latest = session.get(f"{DUMP_BASE}/LATEST", timeout=60)
    latest.raise_for_status()
    name = latest.text.strip()
    if not name or "/" in name:
        raise SystemExit(f"Unexpected LATEST contents: {name!r}")
    return name


# --- 2. Selection ----------------------------------------------------------------------


class Selection(NamedTuple):
    records: list[ArtistRecord]
    # Every artist that passes the bar, most popular first: (popularity, music tags).
    passing: list[tuple[int, frozenset[str]]]


def read_links_and_genres(dump_path: Path, limit: int | None) -> tuple[dict[str, list[str]], set[str]]:
    """Discogs id -> MusicBrainz ids, and every curated genre on an artist."""
    links: dict[str, list[str]] = {}
    genres: set[str] = set()
    for count, entity in enumerate(stream_dump(dump_path), 1):
        for entry in entity.get("genres") or []:
            if isinstance(entry, dict) and entry.get("name"):
                genres.add(normalize_tag(str(entry["name"])))
        artist_id = str(entity.get("id") or "")
        for discogs_id in discogs_ids(entity):
            links.setdefault(discogs_id, []).append(artist_id)
        if limit is not None and count >= limit * 20:
            break
    logger.info("Discogs links: %s; curated genres: %s", f"{len(links):,}", f"{len(genres):,}")
    return links, genres


def extra_tags(
    args: argparse.Namespace,
    session: requests.Session,
    dump_name: str,
    dump_path: Path,
    work: Path,
) -> tuple[ExtraTags, set[str]]:
    """Album tags and Discogs styles per artist, and the curated genre vocabulary."""
    links, genres = read_links_and_genres(dump_path, args.limit)
    names: dict[str, str] = {}
    if args.no_extra_tags:
        return ExtraTags({}, {}, names, set()), genres
    extra_genres: set[str] = set()
    # Discogs first, so a refused download is known before the long ones.
    styles = discogs_source(args, session, set(links), work)
    rg_path = args.release_group or download(
        session, f"{DUMP_BASE}/{dump_name}/release-group.tar.xz", work / "release-group.tar.xz"
    )
    albums = album_tags(rg_path, names, extra_genres)
    if not args.release_group:
        rg_path.unlink()
    discogs = discogs_styles(styles, links, names, extra_genres)
    return ExtraTags(albums, discogs, names, extra_genres), genres | extra_genres


def discogs_source(
    args: argparse.Namespace, session: requests.Session, wanted: set[str], work: Path
) -> DiscogsStyles:
    """This month's Discogs styles; if Discogs refuses the download, the ones saved by
    an earlier run (``--discogs-cache``). Fails if there are neither."""
    if args.discogs_masters:
        return read_discogs_masters(args.discogs_masters, wanted, args.discogs_masters.name)
    url = latest_discogs_masters(session)
    if url:
        try:
            path = download(session, url, work / "masters.xml.gz")
            styles = read_discogs_masters(path, wanted, url)
            path.unlink()
            if args.discogs_cache:
                save_discogs_styles(args.discogs_cache, styles)
            return styles
        except (requests.RequestException, OSError, ElementTree.ParseError) as error:
            logger.warning("Discogs download failed: %s", error)
    if args.discogs_cache and args.discogs_cache.is_file():
        styles = load_discogs_styles(args.discogs_cache)
        write_summary(
            "Discogs",
            f"Discogs refused this month's download, so the styles saved from `{styles.source}` were used.",
        )
        return styles
    raise SystemExit("Discogs refused the download and no saved Discogs styles exist (--discogs-cache)")


def load_area_types(
    args: argparse.Namespace, session: requests.Session, dump_name: str, work: Path
) -> dict[str, str]:
    """Area MBID -> type, from the area dump published with the artist dump. The
    artist dump leaves area types out, and the city needs them."""
    if args.areas:
        path = args.areas
    else:
        name = latest_dump_name(session) if args.input else dump_name
        path = download(session, f"{DUMP_BASE}/{name}/area.tar.xz", work / "area.tar.xz")
    types = read_area_types(path)
    logger.info("%s area types read", f"{len(types):,}")
    if not args.areas:
        path.unlink(missing_ok=True)
    return types


def select_artists(
    dump_path: Path,
    extra: ExtraTags,
    genres: set[str],
    map_size: int,
    min_music_tags: int,
    limit: int | None,
    area_types: Mapping[str, str] = NO_TYPES,
) -> Selection:
    """The top ``map_size`` artists with at least ``min_music_tags`` music tags.

    A music tag is a curated genre (MusicBrainz, on any artist or album) or a Discogs
    genre/style, or a tag matching a genre-family rule, used by at least
    MIN_TAG_ARTISTS artists (as in the map's feature vocabulary). Ranked by
    popularity, then by number of music tags.
    """
    family_cache: dict[str, bool] = {}

    def is_music(key: str) -> bool:
        if key in genres:
            return True
        if key not in family_cache:
            family_cache[key] = tag_family(key) is not None
        return family_cache[key]

    # Keep a margin, since the tag-frequency rule can only be applied at the end.
    keep = int(map_size * 1.15) + 1_000
    heap: list[tuple[int, int, str, ArtistRecord]] = []
    light: list[tuple[int, int, str, frozenset[str]]] = []
    frequency: Counter[str] = Counter()
    started = time.perf_counter()
    seen = 0
    for entity in stream_dump(dump_path):
        record = extract_artist(entity, 0, area_types)
        if record is None:
            continue
        record = enrich(record, extra)
        if not record.tag_weights:
            continue
        extra_counts = {
            **extra.albums.get(record.artist_id, {}),
            **extra.discogs.get(record.artist_id, {}),
        }
        if is_non_artist(record.artist_id, record.name, primary_genre(record)) or (
            extra_counts and is_hate_music(extra_counts)
        ):
            continue
        seen += 1
        music = frozenset(key for key in record.tag_weights if is_music(key))
        frequency.update(music)
        if len(music) >= min_music_tags:
            item = (record.popularity, len(music), record.artist_id)
            light.append((*item, music))
            if len(heap) < keep:
                heapq.heappush(heap, (*item, record))
            elif item > heap[0][:3]:
                heapq.heapreplace(heap, (*item, record))
        if limit is not None and seen >= limit:
            break

    def profile(tags: Iterable[str]) -> frozenset[str]:
        return frozenset(key for key in tags if frequency[key] >= MIN_TAG_ARTISTS)

    passing = [(pop, tags) for pop, _, _, tags in light]
    passing = [(pop, profile(tags)) for pop, tags in passing]
    order = sorted(
        range(len(light)), key=lambda i: (-light[i][0], -len(passing[i][1]), light[i][2])
    )
    passing = [passing[i] for i in order if len(passing[i][1]) >= min_music_tags]
    records = []
    for _, _, _, record in sorted(heap, key=lambda item: (-item[0], -item[1], item[2])):
        if len(profile(key for key in record.tag_weights if is_music(key))) >= min_music_tags:
            records.append(record)
    logger.info(
        "Selection: %s artists after the filters, %s with ≥ %s music tags, %s on the map "
        "(%.0f seconds)",
        f"{seen:,}",
        f"{len(passing):,}",
        min_music_tags,
        f"{min(len(records), map_size):,}",
        time.perf_counter() - started,
    )
    return Selection(records[:map_size], passing)


# --- 3. Layout -------------------------------------------------------------------------


def layout(records: list[ArtistRecord]) -> tuple[np.ndarray, list[list[str]]]:
    """Map coordinates (±1000 frame, 2 decimals) and similar ids for every record."""
    started = time.perf_counter()
    _, matrix = fit_feature_model(records)
    representatives, inverse = unique_rows(matrix)
    fitted = matrix[representatives]
    logger.info(
        "Map: %s artists, %s distinct tag profiles, %s tags",
        len(records),
        len(representatives),
        matrix.shape[1],
    )
    knn = exact_cosine_knn(fitted, UMAP_NEIGHBORS)
    umap_model = umap.UMAP(
        n_components=2,
        metric="cosine",
        n_neighbors=UMAP_NEIGHBORS,
        min_dist=UMAP_MIN_DIST,
        spread=UMAP_SPREAD,
        low_memory=True,
        random_state=42,
        precomputed_knn=knn,
    )
    embedding = umap_model.fit_transform(fitted)[inverse]
    del umap_model, knn
    gc.collect()
    if not np.isfinite(embedding).all():
        raise ValueError("UMAP produced non-finite coordinates")
    center, span = coordinate_frame(embedding)
    framed = spread_stacks(apply_frame(embedding, center, span), MIN_POINT_DISTANCE)
    coordinates = np.round(separate_points(framed, MIN_POINT_DISTANCE), 2)
    logger.info("Layout done (%.0f seconds)", time.perf_counter() - started)

    started = time.perf_counter()
    similar = similar_artists(matrix, records)
    logger.info("Similar artists done (%.0f seconds)", time.perf_counter() - started)
    return coordinates, similar


def spread_stacks(points: np.ndarray, min_distance: float, seed: int = 7) -> np.ndarray:
    """Scatter points that share a ``min_distance`` grid cell into a soft random cloud
    around the cell's first point (the most popular, as rows are sorted by popularity).

    Artists with identical tags land on exactly the same spot, sometimes thousands at
    a time, and a stack of n points has n²/2 close pairs, too many for
    separate_points to push apart pair by pair. The cloud is Gaussian, sized so about
    one point sits per ``min_distance`` disc, which leaves only a few close pairs.
    """
    points = points.astype(np.float64, copy=True)
    if len(points) < 2:
        return points
    cells = np.floor(points / min_distance).astype(np.int64)
    _, group, counts = np.unique(cells, axis=0, return_inverse=True, return_counts=True)
    group = group.reshape(-1)
    order = np.argsort(group, kind="stable")
    starts = np.concatenate(([0], np.cumsum(counts)[:-1]))
    rank = np.empty(len(points), dtype=np.int64)
    rank[order] = np.arange(len(points)) - starts[group[order]]
    first = np.empty(len(counts), dtype=np.int64)
    first[group[order[starts]]] = order[starts]
    stacked = (counts[group] > 1) & (rank > 0)
    if not stacked.any():
        return points
    rng = np.random.default_rng(seed)
    # Cloud radius ~ min_distance * sqrt(n) holds n points about min_distance apart.
    sigma = 0.55 * min_distance * np.sqrt(counts[group[stacked]])
    offsets = rng.normal(size=(int(stacked.sum()), 2)) * sigma[:, None]
    points[stacked] = points[first[group[stacked]]] + offsets
    logger.info(
        "Scattered %s stacks of artists with identical tags (largest: %s)",
        int((counts > 1).sum()),
        int(counts.max()),
    )
    return points


def map_quality(
    records: list[ArtistRecord], coordinates: np.ndarray, similar: list[list[str]]
) -> dict[str, float]:
    """How well the map keeps alike artists together:

    * ``neighbours_same_family``: share of each artist's QUALITY_NEIGHBOURS nearest
      dots on the map that are in its genre family (averaged);
    * ``similar_same_family``: the same for its similar-artists list;
    * ``in_clumps``: share of artists whose exact tag profile is shared by CLUMP or
      more artists (they sit in tight, featureless blobs);
    * ``largest_clump``: the biggest such group.
    """
    families = np.array([genre_family(record) for record in records])
    k = min(QUALITY_NEIGHBOURS, len(records) - 1)
    neighbours = 0.0
    if k > 0:
        _, nearest = cKDTree(coordinates).query(coordinates, k=k + 1)
        neighbours = float((families[nearest[:, 1:]] == families[:, None]).mean())
    index = {record.artist_id: row for row, record in enumerate(records)}
    same = [
        families[index[other]] == families[row]
        for row, others in enumerate(similar)
        for other in others
        if other in index
    ]
    profiles = Counter(frozenset(record.tag_weights) for record in records)
    clumped = sum(size for size in profiles.values() if size >= CLUMP)
    return {
        "neighbours_same_family": round(neighbours, 3),
        "similar_same_family": round(float(np.mean(same)) if same else 0.0, 3),
        "in_clumps": round(clumped / max(len(records), 1), 3),
        "largest_clump": max(profiles.values(), default=0),
    }


# --- 4. Outputs --------------------------------------------------------------------------


def write_outputs(
    records: list[ArtistRecord],
    coordinates: np.ndarray,
    similar: list[list[str]],
    map_dir: Path,
    csv_path: Path,
) -> Path:
    map_dir.mkdir(parents=True, exist_ok=True)
    points_path = map_dir / "map_points.json"
    points = [
        map_point(record, float(coordinates[index, 0]), float(coordinates[index, 1]))
        for index, record in enumerate(records)
    ]
    data = orjson.dumps(points)
    if len(data) > MAX_MAP_FILE_BYTES:
        raise SystemExit(
            f"map_points.json would be {len(data) / 2**20:.1f} MiB, over the "
            f"{MAX_MAP_FILE_BYTES / 2**20:.0f} MiB Cloudflare Pages limit; lower --map-size"
        )
    temp = points_path.with_name(points_path.name + ".partial")
    temp.write_bytes(data)
    temp.replace(points_path)
    build_sphere_map(points_path, map_dir)

    csv_path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(csv_path, "wt", encoding="utf-8", newline="", compresslevel=6) as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(SYNC_COLUMNS)
        for index, record in enumerate(records):
            row = metadata_row(
                record, float(coordinates[index, 0]), float(coordinates[index, 1]), similar[index]
            )
            writer.writerow((*row, 1, genre_family(record), record.city, record.city_mbid))
    logger.info(
        "Wrote %s (%.1f MiB), its sphere file, and %s (%s rows)",
        points_path,
        len(data) / 2**20,
        csv_path,
        len(records),
    )
    return points_path


UPSERT_SQL = """
INSERT INTO public.bands (
    id, name, type, country, begin_year, end_year, ended, primary_genre,
    tags, x, y, popularity, similar_ids, tier, family, city, city_mbid, city_source, synced_at
) VALUES %s
ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    type = EXCLUDED.type,
    country = EXCLUDED.country,
    begin_year = EXCLUDED.begin_year,
    end_year = EXCLUDED.end_year,
    ended = EXCLUDED.ended,
    primary_genre = EXCLUDED.primary_genre,
    tags = EXCLUDED.tags,
    x = EXCLUDED.x,
    y = EXCLUDED.y,
    popularity = EXCLUDED.popularity,
    similar_ids = EXCLUDED.similar_ids,
    tier = EXCLUDED.tier,
    family = EXCLUDED.family,
    -- A city from Wikidata (pipeline/wikidata_cities.py) stays until MusicBrainz has one.
    city = CASE WHEN EXCLUDED.city IS NULL AND public.bands.city_source = 'wikidata'
                THEN public.bands.city ELSE EXCLUDED.city END,
    city_mbid = CASE WHEN EXCLUDED.city IS NULL AND public.bands.city_source = 'wikidata'
                     THEN public.bands.city_mbid ELSE EXCLUDED.city_mbid END,
    city_source = CASE WHEN EXCLUDED.city IS NOT NULL THEN EXCLUDED.city_source
                       WHEN public.bands.city_source = 'wikidata' THEN 'wikidata' END,
    synced_at = EXCLUDED.synced_at
"""
UPSERT_TEMPLATE = (
    "(%s, %s, %s, %s, %s, %s, %s, %s, %s::text[], %s, %s, %s, %s::text[], %s, %s, %s, %s, %s, %s)"
)
# Rows this sync did not write: deleted, unless somebody starred them (the favourites
# foreign key is ON DELETE RESTRICT); those stay, as Tier 2.
DELETE_STALE_SQL = """
DELETE FROM public.bands AS b
WHERE (b.synced_at IS NULL OR b.synced_at < %(started)s)
  AND NOT EXISTS (SELECT 1 FROM public.favourites AS f WHERE f.band_id = b.id)
"""
DEMOTE_STALE_SQL = """
UPDATE public.bands SET tier = 2
WHERE (synced_at IS NULL OR synced_at < %(started)s) AND tier <> 2
"""


def read_sync_rows(csv_path: Path) -> Iterator[tuple[Any, ...]]:
    with gzip.open(csv_path, "rt", encoding="utf-8", newline="") as handle:
        reader = csv.reader(handle)
        header = next(reader, None)
        if tuple(header or ()) != SYNC_COLUMNS:
            raise SystemExit(f"{csv_path} does not have the expected header {SYNC_COLUMNS}")
        for row in reader:
            (artist_id, name, artist_type, country, begin, end, ended, genre, tags, x, y,
             popularity, similar, tier, family, city, city_mbid) = row
            yield (
                artist_id,
                name,
                artist_type,
                country,
                int(begin) if begin else None,
                int(end) if end else None,
                ended == "true",
                genre,
                tags,
                float(x),
                float(y),
                int(popularity),
                similar,
                int(tier),
                family,
                city or None,
                city_mbid or None,
            )


def upload(csv_path: Path, database_url: str, force: bool) -> None:
    import psycopg2
    from psycopg2.extras import execute_values

    tier1_rows = sum(1 for row in read_sync_rows(csv_path) if row[13] == 1)
    connection = psycopg2.connect(database_url)
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT now(), count(*) FILTER (WHERE tier = 1) FROM public.bands")
            started, current_tier1 = cursor.fetchone()
        connection.commit()
        if not force and current_tier1 and tier1_rows < MIN_TIER1_KEPT * current_tier1:
            raise SystemExit(
                f"Refusing to upload: {tier1_rows} Tier 1 rows would replace {current_tier1} "
                f"(below {MIN_TIER1_KEPT:.0%}). Pass --force if this is intended."
            )

        logger.info("Upserting into public.bands (sync started %s)", started.isoformat())
        batch: list[tuple[Any, ...]] = []
        written = 0

        def flush() -> None:
            nonlocal written
            with connection.cursor() as cursor:
                execute_values(cursor, UPSERT_SQL, batch, template=UPSERT_TEMPLATE, page_size=len(batch))
            connection.commit()
            written += len(batch)
            if written % LOG_EVERY < len(batch) or written < len(batch) * 2:
                logger.info("Upserted %s rows", written)
            batch.clear()

        for row in read_sync_rows(csv_path):
            city = row[SYNC_COLUMNS.index("city")]
            batch.append((*row, "musicbrainz" if city else None, started))
            if len(batch) >= UPSERT_BATCH:
                flush()
        if batch:
            flush()
        logger.info("Upserted %s rows in total", written)

        with connection.cursor() as cursor:
            cursor.execute(DELETE_STALE_SQL, {"started": started})
            deleted = cursor.rowcount
            cursor.execute(DEMOTE_STALE_SQL, {"started": started})
            demoted = cursor.rowcount
            cursor.execute("SELECT tier, count(*) FROM public.bands GROUP BY tier ORDER BY tier")
            tiers = dict(cursor.fetchall())
        connection.commit()
        logger.info(
            "Removed %s artists that dropped out; kept %s starred ones as Tier 2. "
            "public.bands now: %s",
            deleted,
            demoted,
            ", ".join(f"tier {tier}: {count}" for tier, count in sorted(tiers.items())),
        )
    finally:
        connection.close()


# --- CLI ---------------------------------------------------------------------------------


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--map-size", type=int, default=155_000, help="Most artists on the map.")
    parser.add_argument(
        "--min-music-tags", type=int, default=3, help="Fewest music tags an artist needs."
    )
    parser.add_argument("--limit", type=int, help="Stop after this many artists (quick tests).")
    parser.add_argument("--input", type=Path, help="A local artist.tar.xz instead of downloading the latest.")
    parser.add_argument("--areas", type=Path, help="A local area.tar.xz instead of downloading the latest.")
    parser.add_argument("--release-group", type=Path, help="A local release-group.tar.xz.")
    parser.add_argument("--discogs-masters", type=Path, help="A local Discogs masters.xml.gz.")
    parser.add_argument(
        "--discogs-cache",
        type=Path,
        help="Save the Discogs styles here, and use them if Discogs refuses a later download.",
    )
    parser.add_argument(
        "--no-extra-tags",
        action="store_true",
        help="Use only the artists' own tags (no album tags or Discogs styles).",
    )
    parser.add_argument("--output-dir", type=Path, default=ROOT / "output", help="Where bands_sync.csv.gz goes.")
    parser.add_argument("--dry-run", action="store_true", help="Write everything to a temp folder; no database.")
    parser.add_argument("--no-upload", action="store_true", help="Write the files but leave the database alone.")
    parser.add_argument("--upload-from", type=Path, help="Only upsert this bands_sync.csv.gz, then exit.")
    parser.add_argument("--force", action="store_true", help="Upload even if the map would shrink a lot.")
    parser.add_argument(
        "--report",
        action="store_true",
        help="Only count how many artists qualify, and how many at each map size; write nothing.",
    )
    parser.add_argument(
        "--keep-dump",
        type=Path,
        help="Move the downloaded dump here instead of deleting it (for build_wiki_links.py).",
    )
    args = parser.parse_args()
    for name in ("limit", "map_size", "min_music_tags"):
        value = getattr(args, name)
        if value is not None and value < 1:
            parser.error(f"--{name.replace('_', '-')} must be at least 1")
    return args


REPORT_SIZES = (100_000, 150_000, 200_000, 250_000, 300_000, 400_000, 500_000)


def selection_report(selection: Selection, min_music_tags: int) -> str:
    """Markdown: how many artists qualify, and what each map size would hold."""
    passing = selection.passing
    popular = sum(1 for popularity, _ in passing if popularity > 0)
    lines = [
        (
            f"Artists with ≥ {min_music_tags} music tags (own, album and Discogs tags): "
            f"**{len(passing):,}**, of which **{popular:,}** have popularity > 0."
        ),
        "",
        f"| Map size | Popularity of the last one | Artists in clumps of {CLUMP}+ identical tag sets | Largest clump |",
        "| ---: | ---: | ---: | ---: |",
    ]
    for size in (*[size for size in REPORT_SIZES if size < len(passing)], len(passing)):
        chosen = passing[:size]
        clumps = Counter(tags for _, tags in chosen)
        clumped = sum(count for count in clumps.values() if count >= CLUMP)
        lines.append(
            f"| {size:,} | {chosen[-1][0]:,} | {clumped:,} ({clumped / size:.0%}) | "
            f"{max(clumps.values()):,} |"
        )
    return "\n".join(lines) + "\n"


def expected_artists(args: argparse.Namespace) -> int:
    """How many artists this run should find (see MIN_FILL)."""
    wanted = min(args.map_size, args.limit or args.map_size)
    try:
        previous = json.loads(LAST_SYNC.read_text())
        previous_size = int(previous.get("artists") or previous["tier1"])
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        previous_size = 0
    return min(wanted, previous_size) if previous_size else wanted


def database_url() -> str:
    url = os.environ.get("SUPABASE_DB_URL")
    if not url:
        raise SystemExit("SUPABASE_DB_URL is not set")
    return url


def write_summary(title: str, text: str) -> None:
    print(text)
    summary_file = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_file:
        with open(summary_file, "a", encoding="utf-8") as handle:
            handle.write(f"## {title}\n\n{text}\n")


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    args = parse_args()
    if args.upload_from:
        upload(args.upload_from, database_url(), args.force)
        return

    session = dump_session()
    work = Path(tempfile.mkdtemp(prefix="mu-sync-"))
    if args.input:
        dump_name, dump_path = args.input.name, args.input
    else:
        dump_name = latest_dump_name(session)
        dump_path = download(session, f"{DUMP_BASE}/{dump_name}/artist.tar.xz", work / "artist.tar.xz")

    extra, genres = extra_tags(args, session, dump_name, dump_path, work)
    area_types = load_area_types(args, session, dump_name, work)
    selection = select_artists(
        dump_path, extra, genres, args.map_size, args.min_music_tags, args.limit, area_types
    )
    del area_types
    del extra
    gc.collect()
    if args.report:
        write_summary("Artists per map size", selection_report(selection, args.min_music_tags))
        return

    records = selection.records
    expected = expected_artists(args)
    if len(records) < MIN_FILL * expected:
        raise SystemExit(f"Only {len(records)} artists found, expected about {expected}; nothing written")
    if not args.input:
        if args.keep_dump:
            args.keep_dump.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(dump_path), args.keep_dump)
            logger.info("Kept the dump at %s", args.keep_dump)
        else:
            dump_path.unlink(missing_ok=True)

    coordinates, similar = layout(records)
    quality = map_quality(records, coordinates, similar)

    if args.dry_run:
        map_dir, csv_path = work / "public", work / "bands_sync.csv.gz"
    else:
        map_dir, csv_path = PUBLIC_DIR, args.output_dir / "bands_sync.csv.gz"
    write_outputs(records, coordinates, similar, map_dir, csv_path)
    summary = {
        "dump": dump_name,
        "built_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "run_id": os.environ.get("GITHUB_RUN_ID"),
        "artists": len(records),
        "qualifying": len(selection.passing),
        "min_music_tags": args.min_music_tags,
        "quality": quality,
    }
    summary_path = work / "last_sync.json" if args.dry_run else LAST_SYNC
    summary_path.write_text(json.dumps(summary, indent=2) + "\n")
    write_summary(
        "Map quality",
        "\n".join(
            [
                f"{len(records):,} artists on the map, of {len(selection.passing):,} that qualify.",
                "",
                "| Measure | Value |",
                "| --- | ---: |",
                f"| Nearest {QUALITY_NEIGHBOURS} dots in the same genre family | {quality['neighbours_same_family']:.1%} |",
                f"| Similar artists in the same genre family | {quality['similar_same_family']:.1%} |",
                f"| Artists in clumps of {CLUMP}+ identical tag sets | {quality['in_clumps']:.1%} |",
                f"| Largest clump | {quality['largest_clump']:,} |",
            ]
        ),
    )

    if args.dry_run:
        logger.info("Dry run: outputs are in %s; the database was not touched", work)
    elif not args.no_upload:
        upload(csv_path, database_url(), args.force)


if __name__ == "__main__":
    main()
