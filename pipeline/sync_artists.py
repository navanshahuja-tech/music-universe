"""Monthly two-tier artist sync from the latest MusicBrainz JSON dump.

Tier 1: the top ``--tier1-size`` artists (default 75,000). They are the map:
web/public/map_points.json and map_points_sphere.json.
Tier 2: the next artists up to ``--total-size`` (default 300,000). They exist only in
public.bands, placed in the same coordinate frame so they sit in their genre's
neighbourhood. The map draws them as faint dust from web/public/tier2_dust.bin and,
zoomed in, as dots fetched with the get_tier2_in_box RPC.

It reuses build_musicbrainz_map.py, so ranking (spam-resistant popularity),
non-artist filters, genre families, the UMAP layout and the file formats are the
ones the site already uses:

1. Download the latest dump (or read ``--input``) and keep the top ``--total-size``.
2. Lay out Tier 1 exactly like build_musicbrainz_map.py (UMAP on exact neighbours).
3. Place Tier 2 with ``umap_model.transform()`` in batches of 25,000, using the
   Tier 1 tag vocabulary and an exact cosine neighbour search, then push stacked
   Tier 2 artists apart (Tier 1 stays where it is).
4. Write the map files, web/public/tier2_dust.bin, output/bands_sync.csv.gz (every
   row, with its tier and genre family) and pipeline/last_sync.json.
5. Upsert into public.bands (``--upload-from`` does only this step; the monthly
   workflow runs it after the map PR is merged, so database and site match).

Local test without downloading or writing anything real:

    python pipeline/sync_artists.py --input artist.tar.xz --limit 2000 --tier1-size 500 --dry-run
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import gc
import gzip
import hashlib
import json
import logging
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Iterator

import numpy as np
import orjson
import requests
import umap
from scipy.sparse import csr_matrix, vstack
from scipy.spatial import cKDTree
from sklearn.preprocessing import normalize

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from build_musicbrainz_map import (  # noqa: E402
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
    fit_feature_model,
    genre_family,
    map_point,
    metadata_row,
    read_top_artists,
    separate_points,
    similar_artists,
    tag_family,
    transform_features,
    unique_rows,
)

logger = logging.getLogger("sync_artists")

DUMP_BASE = "https://data.metabrainz.org/pub/musicbrainz/data/json-dumps"
USER_AGENT = "MyMusicUniverse-sync/1.0 (+https://www.mymusicuniverse.com)"
DOWNLOAD_CHUNK = 8 * 1024 * 1024
TIER2_BATCH = 25_000
UPSERT_BATCH = 5_000
LOG_EVERY = 25_000
# A run must find at least this share of the artists it can expect, or nothing is
# written: the previous run's total (pipeline/last_sync.json) when there is one, since
# MusicBrainz has fewer tagged artists than --total-size (272,466 in December 2026),
# otherwise enough to fill the map.
MIN_FILL = 0.9
# An upload must keep at least this share of the Tier 1 artists now in the database.
MIN_TIER1_KEPT = 0.9
# Tier 2 artists with no tag in the Tier 1 vocabulary sit within this many map units
# of their family's centre.
FALLBACK_JITTER = 6.0

SYNC_COLUMNS = (*CSV_COLUMNS, "tier", "family")
# How many times Tier 2 is pushed apart (from itself and from the fixed Tier 1 dots).
TIER2_SEPARATION_ITERATIONS = 60
# Stop pushing apart if the close pairs alone would need more memory than this many.
MAX_SEPARATION_PAIRS = 5_000_000
DUST_MAGIC = b"MUD1"
PUBLIC_DIR = ROOT / "web" / "public"
DUST_FILE = "tier2_dust.bin"
LAST_SYNC = ROOT / "pipeline" / "last_sync.json"


# --- 1. Dump -------------------------------------------------------------------------


def download_latest_dump(directory: Path) -> tuple[str, Path]:
    """Stream the newest artist.tar.xz to ``directory``; returns (dump name, path)."""
    session = requests.Session()
    session.headers["User-Agent"] = USER_AGENT
    latest = session.get(f"{DUMP_BASE}/LATEST", timeout=60)
    latest.raise_for_status()
    name = latest.text.strip()
    if not name or "/" in name:
        raise SystemExit(f"Unexpected LATEST contents: {name!r}")
    url = f"{DUMP_BASE}/{name}/artist.tar.xz"
    path = directory / "artist.tar.xz"
    logger.info("Downloading %s", url)
    started = time.perf_counter()
    written = 0
    with session.get(url, stream=True, timeout=120) as response:
        response.raise_for_status()
        with path.open("wb") as target:
            for chunk in response.iter_content(DOWNLOAD_CHUNK):
                target.write(chunk)
                written += len(chunk)
    logger.info(
        "Downloaded %.1f MB in %.0f seconds", written / 1e6, time.perf_counter() - started
    )
    return name, path


# --- 2/3. Layout -----------------------------------------------------------------------


class ExactCosineIndex:
    """Stands in for UMAP's NN-descent index in ``transform()``.

    The Tier 1 layout is fitted on exact neighbours (precomputed_knn), which leaves
    UMAP without a search index; this answers its ``query`` with exact cosine
    neighbours among the fitted rows, the same way build_musicbrainz_map does.
    """

    _angular_trees = True

    def __init__(self, fitted: csr_matrix, chunk_size: int = 500) -> None:
        self._transposed = normalize(fitted).astype(np.float32).T.tocsc()
        self._chunk_size = chunk_size

    def query(self, query: Any, k: int, epsilon: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
        matrix = normalize(csr_matrix(query)).astype(np.float32).tocsr()
        count = matrix.shape[0]
        indices = np.empty((count, k), dtype=np.int32)
        distances = np.empty((count, k), dtype=np.float32)
        for start in range(0, count, self._chunk_size):
            stop = min(start + self._chunk_size, count)
            sims = np.asarray((matrix[start:stop] @ self._transposed).todense(), dtype=np.float32)
            candidates = np.argpartition(-sims, k - 1, axis=1)[:, :k]
            order = np.argsort(-np.take_along_axis(sims, candidates, axis=1), axis=1)
            best = np.take_along_axis(candidates, order, axis=1)
            indices[start:stop] = best
            distances[start:stop] = np.clip(1.0 - np.take_along_axis(sims, best, axis=1), 0.0, 2.0)
        return indices, distances


def _fallback_position(
    record: ArtistRecord, centres: dict[str, np.ndarray], default: np.ndarray, jitter: float
) -> np.ndarray:
    """Family centre (in raw UMAP units) plus a jitter of up to ``jitter``, fixed by the id."""
    base = centres.get(genre_family(record), default)
    digest = hashlib.sha256(record.artist_id.encode()).digest()
    angle = digest[0] / 255.0 * 2.0 * np.pi
    radius = digest[1] / 255.0 * jitter
    return base + radius * np.array([np.cos(angle), np.sin(angle)])


def layout(records: list[ArtistRecord], tier1_size: int) -> tuple[np.ndarray, list[list[str]]]:
    """Map coordinates (±1000 frame, 2 decimals) and similar ids for every record."""
    tier1, tier2 = records[:tier1_size], records[tier1_size:]

    started = time.perf_counter()
    model, tier1_matrix = fit_feature_model(tier1)
    representatives, inverse = unique_rows(tier1_matrix)
    fitted = tier1_matrix[representatives]
    logger.info(
        "Tier 1: %s artists, %s distinct tag profiles, %s tags",
        len(tier1),
        len(representatives),
        tier1_matrix.shape[1],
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
    unique_embedding = umap_model.fit_transform(fitted)
    umap_model._knn_search_index = ExactCosineIndex(fitted)
    embedding = unique_embedding[inverse]
    if not np.isfinite(embedding).all():
        raise ValueError("UMAP produced non-finite coordinates")
    center, span = coordinate_frame(embedding)
    tier1_xy = np.round(
        separate_points(apply_frame(embedding, center, span), MIN_POINT_DISTANCE), 2
    )
    logger.info("Tier 1 layout done (%.0f seconds)", time.perf_counter() - started)

    tier2_xy = np.empty((len(tier2), 2), dtype=np.float64)
    tier2_matrix = csr_matrix((0, tier1_matrix.shape[1]), dtype=tier1_matrix.dtype)
    if tier2:
        started = time.perf_counter()
        tier2_matrix = transform_features(model, tier2)
        families = np.array([genre_family(record) for record in tier1])
        centres = {
            family: np.median(embedding[families == family], axis=0)
            for family in set(families.tolist())
        }
        default = np.median(embedding, axis=0)
        jitter = FALLBACK_JITTER * span / 2000.0  # map units -> raw UMAP units
        placed_by_family = 0
        for start in range(0, len(tier2), TIER2_BATCH):
            stop = min(start + TIER2_BATCH, len(tier2))
            batch = tier2_matrix[start:stop]
            raw = np.full((stop - start, 2), np.nan)
            has_tags = np.diff(batch.indptr) > 0
            if has_tags.any():
                raw[has_tags] = umap_model.transform(batch[has_tags])
            for row in np.flatnonzero(~np.isfinite(raw).all(axis=1)):
                raw[row] = _fallback_position(tier2[start + row], centres, default, jitter)
                placed_by_family += 1
            tier2_xy[start:stop] = apply_frame(raw, center, span)
            del batch, raw
            gc.collect()
            logger.info("Tier 2 placed: %s / %s", stop, len(tier2))
        logger.info(
            "Tier 2 layout done (%.0f seconds); %s placed at their family centre "
            "(no tag shared with Tier 1)",
            time.perf_counter() - started,
            placed_by_family,
        )
        started = time.perf_counter()
        tier2_xy = separate_from_fixed(tier1_xy, tier2_xy, MIN_POINT_DISTANCE)
        logger.info("Tier 2 spread out (%.0f seconds)", time.perf_counter() - started)
    tier2_xy = np.round(tier2_xy, 2)

    started = time.perf_counter()
    similar = similar_artists(vstack([tier1_matrix, tier2_matrix]).tocsr(), records, candidate_count=len(tier1))
    logger.info("Similar artists done (%.0f seconds)", time.perf_counter() - started)
    return np.vstack([tier1_xy, tier2_xy]), similar


def separate_from_fixed(
    fixed: np.ndarray,
    moving: np.ndarray,
    min_distance: float,
    iterations: int = TIER2_SEPARATION_ITERATIONS,
    seed: int = 42,
) -> np.ndarray:
    """Push the ``moving`` points (Tier 2) apart from each other and away from the
    ``fixed`` ones (Tier 1, already laid out), like build_musicbrainz_map's
    separate_points, so no Tier 2 dot hides another or sits on a Tier 1 dot.

    A pair of moving points shares the overlap; a moving point next to a fixed one
    takes all of it. Stops early once no pair is closer than ``min_distance``.
    """
    if len(moving) == 0:
        return moving
    moving = spread_stacks(moving, min_distance)
    points = np.vstack([fixed, moving]).astype(np.float64)
    is_fixed = np.zeros(len(points), dtype=bool)
    is_fixed[: len(fixed)] = True
    rng = np.random.default_rng(seed)
    for iteration in range(iterations):
        tree = cKDTree(points)
        # Counted first (cheap), so a dense patch can't run the runner out of memory.
        close = (int(tree.count_neighbors(tree, min_distance)) - len(points)) // 2
        if close > MAX_SEPARATION_PAIRS:
            logger.warning(
                "Tier 2 overlap removal stopped after %s iterations: %s close pairs left", iteration, close
            )
            break
        pairs = tree.query_pairs(min_distance, output_type="ndarray")
        if len(pairs):
            pairs = pairs[~(is_fixed[pairs[:, 0]] & is_fixed[pairs[:, 1]])]
        if len(pairs) == 0:
            logger.info("Tier 2 overlap removal converged after %s iterations", iteration)
            break
        first, second = pairs[:, 0], pairs[:, 1]
        delta = points[second] - points[first]
        distance = np.linalg.norm(delta, axis=1)
        coincident = distance < 1e-9
        if coincident.any():
            angles = rng.uniform(0.0, 2.0 * np.pi, int(coincident.sum()))
            delta[coincident] = np.column_stack((np.cos(angles), np.sin(angles)))
            distance[coincident] = 1.0
        push = delta / distance[:, None] * ((min_distance - distance) / 2.0)[:, None] * 0.6
        # The point next to a fixed one moves the whole overlap on its own.
        one_fixed = (is_fixed[first] | is_fixed[second])[:, None]
        push = np.where(one_fixed, push * 2.0, push)
        movement = np.zeros_like(points)
        np.add.at(movement, first, -push)
        np.add.at(movement, second, push)
        movement[is_fixed] = 0.0
        points += movement
    else:
        logger.info("Tier 2 overlap removal stopped after %s iterations", iterations)
    return points[len(fixed):]


def spread_stacks(points: np.ndarray, min_distance: float, seed: int = 7) -> np.ndarray:
    """Scatter points that share a ``min_distance`` grid cell into a soft random cloud
    around the cell's first point (the most popular, as rows are sorted by popularity).

    Tier 2 artists with identical tags land on exactly the same spot, thousands at a
    time, and a stack of n points has n²/2 close pairs, too many to push apart pair by
    pair. The cloud is Gaussian, sized so about one point sits per ``min_distance``
    disc, so it reads as dust rather than a pattern and leaves only a few close pairs.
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
        "Scattered %s stacks of Tier 2 artists (largest: %s)", int((counts > 1).sum()), int(counts.max())
    )
    return points


# --- 4. Outputs --------------------------------------------------------------------------


def write_outputs(
    records: list[ArtistRecord],
    coordinates: np.ndarray,
    similar: list[list[str]],
    tier1_size: int,
    map_dir: Path,
    csv_path: Path,
    dump_name: str,
) -> Path:
    map_dir.mkdir(parents=True, exist_ok=True)
    points_path = map_dir / "map_points.json"
    points = [
        map_point(record, float(coordinates[index, 0]), float(coordinates[index, 1]))
        for index, record in enumerate(records[:tier1_size])
    ]
    temp = points_path.with_name(points_path.name + ".partial")
    temp.write_bytes(orjson.dumps(points))
    temp.replace(points_path)
    build_sphere_map(points_path, map_dir)
    write_dust(records[tier1_size:], coordinates[tier1_size:], map_dir / DUST_FILE, dump_name)

    csv_path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(csv_path, "wt", encoding="utf-8", newline="", compresslevel=6) as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(SYNC_COLUMNS)
        for index, record in enumerate(records):
            row = metadata_row(record, float(coordinates[index, 0]), float(coordinates[index, 1]), similar[index])
            writer.writerow((*row, 1 if index < tier1_size else 2, genre_family(record)))
    logger.info(
        "Wrote %s (%s bytes), its sphere file, and %s (%s rows)",
        points_path,
        points_path.stat().st_size,
        csv_path,
        len(records),
    )
    return points_path


def write_dust(records: list[ArtistRecord], coordinates: np.ndarray, path: Path, dump_name: str) -> None:
    """Tier 2 as a compact binary the map draws as faint "dust" (web/src/tier2Dust.ts).

    Layout, little-endian: b"MUD1"; uint32 header length; a JSON header (count,
    families, bounds [min_x, min_y, max_x, max_y], dump), padded with spaces to a
    multiple of 4 bytes; ``count`` (x, y) uint16 pairs spread over the bounds; then
    ``count`` uint8 indexes into families. Rows are most popular first, so a reader can
    take a prefix.
    """
    count = len(records)
    families = sorted({genre_family(record) for record in records})
    index = {family: position for position, family in enumerate(families)}
    if count:
        low = np.floor(coordinates.min(axis=0))
        high = np.ceil(coordinates.max(axis=0))
    else:
        low, high = np.array([-1000.0, -1000.0]), np.array([1000.0, 1000.0])
    size = np.maximum(high - low, 1.0)
    header = orjson.dumps(
        {
            "count": count,
            "families": families,
            "bounds": [float(low[0]), float(low[1]), float(high[0]), float(high[1])],
            "dump": dump_name,
        }
    )
    header += b" " * (-len(header) % 4)
    quantised = np.clip(np.round((coordinates - low) / size * 65535.0), 0, 65535).astype("<u2")
    family_bytes = np.array([index[genre_family(record)] for record in records], dtype=np.uint8)
    temp = path.with_name(path.name + ".partial")
    with temp.open("wb") as handle:
        handle.write(DUST_MAGIC)
        handle.write(np.array([len(header)], dtype="<u4").tobytes())
        handle.write(header)
        handle.write(quantised.tobytes())
        handle.write(family_bytes.tobytes())
    temp.replace(path)
    logger.info("Wrote %s (%s Tier 2 artists, %s bytes)", path, count, path.stat().st_size)


# --- 5. Database -------------------------------------------------------------------------

UPSERT_SQL = """
INSERT INTO public.bands (
    id, name, type, country, begin_year, end_year, ended, primary_genre,
    tags, x, y, popularity, similar_ids, tier, family, synced_at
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
    synced_at = EXCLUDED.synced_at
"""
UPSERT_TEMPLATE = (
    "(%s, %s, %s, %s, %s, %s, %s, %s, %s::text[], %s, %s, %s, %s::text[], %s, %s, %s)"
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
             popularity, similar, tier, family) = row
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
            batch.append((*row, started))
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
    parser.add_argument("--limit", type=int, help="Stop after this many matching artists (quick tests).")
    parser.add_argument("--tier1-size", type=int, default=75_000, help="Artists on the map (Tier 1).")
    parser.add_argument("--total-size", type=int, default=300_000, help="Artists in public.bands (Tier 1 + 2).")
    parser.add_argument("--min-tags", type=int, default=1, help="Fewest genres/tags an artist needs.")
    parser.add_argument("--input", type=Path, help="A local artist.tar.xz instead of downloading the latest.")
    parser.add_argument("--output-dir", type=Path, default=ROOT / "output", help="Where bands_sync.csv.gz goes.")
    parser.add_argument("--dry-run", action="store_true", help="Write everything to a temp folder; no database.")
    parser.add_argument("--no-upload", action="store_true", help="Write the files but leave the database alone.")
    parser.add_argument("--upload-from", type=Path, help="Only upsert this bands_sync.csv.gz, then exit.")
    parser.add_argument("--force", action="store_true", help="Upload even if Tier 1 would shrink a lot.")
    parser.add_argument(
        "--report",
        action="store_true",
        help="Only count how many artists pass each quality bar (music tags, stacks); write nothing.",
    )
    parser.add_argument(
        "--keep-dump",
        type=Path,
        help="Move the downloaded dump here instead of deleting it (for build_wiki_links.py).",
    )
    args = parser.parse_args()
    for name in ("limit", "tier1_size", "total_size", "min_tags"):
        value = getattr(args, name)
        if value is not None and value < 1:
            parser.error(f"--{name.replace('_', '-')} must be at least 1")
    if args.tier1_size > args.total_size:
        parser.error("--tier1-size cannot be larger than --total-size")
    return args


def quality_report(records: list[ArtistRecord]) -> str:
    """Markdown table: how many artists pass each bar of music tags, and how many of
    those share their exact tag profile with many others (they would stack up).

    A music tag is a curated MusicBrainz genre (on any artist) or a tag that matches a
    genre-family rule, used by at least MIN_TAG_ARTISTS artists, as in the map's own
    feature vocabulary.
    """
    frequency: dict[str, int] = {}
    genres: set[str] = set()
    for record in records:
        genres.update(record.genre_weights)
        for key in record.tag_weights:
            frequency[key] = frequency.get(key, 0) + 1
    musical = {
        key
        for key, count in frequency.items()
        if count >= MIN_TAG_ARTISTS and (key in genres or tag_family(key) is not None)
    }
    profiles = [frozenset(key for key in record.tag_weights if key in musical) for record in records]
    music_counts = np.array([len(profile) for profile in profiles])
    lines = [
        f"Eligible artists in the dump (at least 1 tag, filters applied): **{len(records):,}**",
        "",
        "| Music tags | Artists | In stacks of 20+ identical profiles | Largest stack | Popularity of the last one |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for minimum in (1, 2, 3, 4, 5):
        chosen = [index for index, count in enumerate(music_counts) if count >= minimum]
        groups: dict[frozenset[str], int] = {}
        for index in chosen:
            groups[profiles[index]] = groups.get(profiles[index], 0) + 1
        stacked = sum(size for size in groups.values() if size >= 20)
        largest = max(groups.values(), default=0)
        # records are sorted most popular first.
        last = records[chosen[-1]].popularity if chosen else 0
        lines.append(f"| ≥ {minimum} | {len(chosen):,} | {stacked:,} | {largest:,} | {last:,} |")
    lines += ["", "Top artists by popularity that pass ≥ 3 music tags, at a few cut-offs:", ""]
    passing = [index for index, count in enumerate(music_counts) if count >= 3]
    for size in (75_000, 100_000, 120_000, 150_000):
        if size <= len(passing):
            lines.append(f"- {size:,}: the last one has popularity {records[passing[size - 1]].popularity:,}")
    return "\n".join(lines) + "\n"


def expected_artists(args: argparse.Namespace) -> int:
    """How many artists this run should find (see MIN_FILL)."""
    wanted = min(args.total_size, args.limit or args.total_size)
    try:
        previous = json.loads(LAST_SYNC.read_text())
        previous_total = int(previous["tier1"]) + int(previous["tier2"])
    except (OSError, ValueError, KeyError, TypeError):
        previous_total = 0
    if previous_total:
        return min(wanted, previous_total)
    return min(wanted, args.tier1_size)


def database_url() -> str:
    url = os.environ.get("SUPABASE_DB_URL")
    if not url:
        raise SystemExit("SUPABASE_DB_URL is not set")
    return url


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    args = parse_args()
    if args.upload_from:
        upload(args.upload_from, database_url(), args.force)
        return

    work = Path(tempfile.mkdtemp(prefix="mu-sync-"))
    if args.input:
        dump_name, dump_path = args.input.name, args.input
    else:
        dump_name, dump_path = download_latest_dump(work)

    if args.report:
        records = read_top_artists(
            input_path=dump_path,
            min_tags=1,
            only_groups=False,
            max_artists=10_000_000,
            test_limit=args.limit,
            cache_path=None,
        )
        report = quality_report(records)
        print(report)
        summary_file = os.environ.get("GITHUB_STEP_SUMMARY")
        if summary_file:
            with open(summary_file, "a", encoding="utf-8") as handle:
                handle.write("## Artist quality report\n\n" + report)
        return

    records = read_top_artists(
        input_path=dump_path,
        min_tags=args.min_tags,
        only_groups=False,
        max_artists=args.total_size,
        test_limit=args.limit,
        cache_path=None,
    )
    expected = expected_artists(args)
    if len(records) < MIN_FILL * expected:
        raise SystemExit(f"Only {len(records)} artists found, expected about {expected}; nothing written")
    tier1_size = min(args.tier1_size, len(records))
    if not args.input:
        if args.keep_dump:
            args.keep_dump.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(dump_path), args.keep_dump)
            logger.info("Kept the dump at %s", args.keep_dump)
        else:
            dump_path.unlink(missing_ok=True)

    coordinates, similar = layout(records, tier1_size)

    if args.dry_run:
        map_dir, csv_path = work / "public", work / "bands_sync.csv.gz"
    else:
        map_dir, csv_path = PUBLIC_DIR, args.output_dir / "bands_sync.csv.gz"
    write_outputs(records, coordinates, similar, tier1_size, map_dir, csv_path, dump_name)
    summary = {
        "dump": dump_name,
        "built_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "run_id": os.environ.get("GITHUB_RUN_ID"),
        "tier1": tier1_size,
        "tier2": len(records) - tier1_size,
    }
    summary_path = work / "last_sync.json" if args.dry_run else LAST_SYNC
    summary_path.write_text(json.dumps(summary, indent=2) + "\n")
    logger.info("Summary %s: %s", summary_path, summary)

    if args.dry_run:
        logger.info("Dry run: outputs are in %s; the database was not touched", work)
    elif not args.no_upload:
        upload(csv_path, database_url(), args.force)


if __name__ == "__main__":
    main()
