"""Tags for artists from more than their own MusicBrainz tags.

Many artists have few tags of their own, but their albums do, or Discogs files their
releases under genres and styles. Both are free to download and reuse:

* MusicBrainz release groups (albums, EPs, singles): their tags and genres count for
  every credited artist (release-group.tar.xz, ~1.3 GB).
* Discogs master releases: their genres and styles (CC0 monthly dump,
  masters.xml.gz, ~600 MB), linked to MusicBrainz artists through the artist's
  Discogs URL relationship in the MusicBrainz artist dump.

Extra tags weigh less than the artist's own (EXTRA_WEIGHT per album or master,
capped at EXTRA_CAP per tag), so they fill gaps without outvoting the community.
"""

from __future__ import annotations

import datetime as dt
import gzip
import logging
import re
import tarfile
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any, NamedTuple
from xml.etree import ElementTree

import orjson
import requests

from build_musicbrainz_map import ArtistRecord, is_noisy_tag, normalize_tag, parse_count

logger = logging.getLogger("tag_sources")

DISCOGS_DOWNLOAD = "https://data.discogs.com/?download=data%2F{year}%2Fdiscogs_{date}_masters.xml.gz"
DISCOGS_ARTIST = re.compile(r"discogs\.com/(?:[a-z]{2}/)?artist/(\d+)")
CHUNK = 8 * 1024 * 1024
# Weight of one album or Discogs master carrying a tag, and the most a tag can get
# from them (an artist's own tag weighs its votes × 1–1.5).
EXTRA_WEIGHT = 0.5
EXTRA_CAP = 3.0
# Curated genres from albums and Discogs styles count toward the primary genre, below
# the artist's own genres.
EXTRA_GENRE_WEIGHT = 0.5


def download(session: requests.Session, url: str, path: Path) -> Path:
    logger.info("Downloading %s", url)
    started = time.perf_counter()
    with session.get(url, stream=True, timeout=120) as response:
        response.raise_for_status()
        with path.open("wb") as target:
            for chunk in response.iter_content(CHUNK):
                target.write(chunk)
    logger.info(
        "Downloaded %.0f MB in %.0f s",
        path.stat().st_size / 1e6,
        time.perf_counter() - started,
    )
    return path


def latest_discogs_masters(
    session: requests.Session, rounds: int = 5, wait: float = 120.0
) -> str | None:
    """URL of the newest monthly discogs_YYYYMM01_masters.xml.gz (tries the last 4
    months), or None if Discogs refuses every try.

    The server sends no Content-Type, so the file is recognised by its gzip header.
    Discogs sometimes answers automated downloads with HTTP 403 for a while, so the
    lookup is repeated ``rounds`` times, ``wait`` seconds apart.
    """
    today = dt.datetime.now(dt.UTC).date()
    for attempt in range(rounds):
        if attempt:
            logger.info("Discogs refused every file; trying again in %.0f s", wait)
            time.sleep(wait)
        for back in range(4):
            month = (today.month - 1 - back) % 12 + 1
            year = today.year + (today.month - 1 - back) // 12
            url = DISCOGS_DOWNLOAD.format(year=year, date=f"{year}{month:02d}01")
            try:
                with session.get(url, stream=True, timeout=60) as response:
                    start = next(response.iter_content(2), b"") if response.ok else b""
                    found = start == b"\x1f\x8b"
                    logger.info("Discogs %s: HTTP %s, gzip=%s", url, response.status_code, found)
            except requests.RequestException as error:
                logger.info("Discogs %s: %s", url, error)
                found = False
            if found:
                return url
    return None


def stream_tar_jsonl(path: Path, member_name: str) -> Iterator[dict[str, Any]]:
    """JSON objects, one per line, from one member of a MusicBrainz .tar.xz dump."""
    with tarfile.open(path, mode="r|xz") as archive:
        for member in archive:
            if member.name.lstrip("./") != member_name or not member.isfile():
                continue
            stream = archive.extractfile(member)
            if stream is None:
                raise OSError(f"Could not read {member_name}")
            with stream:
                for count, line in enumerate(stream, 1):
                    if count % 500_000 == 0:
                        logger.info("%s: %s lines", member_name, f"{count:,}")
                    try:
                        value = orjson.loads(line)
                    except orjson.JSONDecodeError:
                        continue
                    if isinstance(value, dict):
                        yield value
            return
    raise FileNotFoundError(f"{member_name} not found in {path}")


def tag_entries(entity: dict[str, Any]) -> Iterator[tuple[str, str, float, bool]]:
    """(normalised tag, display name, votes, is curated genre) of an entity."""
    for field, is_genre in (("genres", True), ("tags", False)):
        entries = entity.get(field)
        if not isinstance(entries, list):
            continue
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            name = str(entry.get("name") or "").strip()
            count = parse_count(entry.get("count"))
            if count <= 0 or not name:
                continue
            yield normalize_tag(name), name, count, is_genre


def discogs_ids(entity: dict[str, Any]) -> list[str]:
    """Discogs artist ids from a MusicBrainz artist's URL relationships."""
    ids = []
    for relation in entity.get("relations") or []:
        if not isinstance(relation, dict) or relation.get("type") != "discogs":
            continue
        match = DISCOGS_ARTIST.search(str((relation.get("url") or {}).get("resource") or ""))
        if match:
            ids.append(match.group(1))
    return ids


class ExtraTags(NamedTuple):
    """Per MusicBrainz artist id: tag key -> number of albums or masters carrying it."""

    albums: dict[str, dict[str, int]]
    discogs: dict[str, dict[str, int]]
    # Display names of the extra tags, and which keys are curated genres or Discogs
    # genres/styles (music tags by definition).
    names: dict[str, str]
    genres: set[str]


def album_tags(path: Path, names: dict[str, str], genres: set[str]) -> dict[str, dict[str, int]]:
    """Tags of release groups, counted per credited artist."""
    tags_by_artist: dict[str, dict[str, int]] = {}
    tagged = 0
    for group in stream_tar_jsonl(path, "mbdump/release-group"):
        tags = []
        for key, name, _, is_genre in tag_entries(group):
            if not key or is_noisy_tag(name, ""):
                continue
            tags.append(key)
            names.setdefault(key, name)
            if is_genre:
                genres.add(key)
        if not tags:
            continue
        tagged += 1
        for credit in group.get("artist-credit") or []:
            artist_id = str(((credit or {}).get("artist") or {}).get("id") or "")
            if not artist_id:
                continue
            counts = tags_by_artist.setdefault(artist_id, {})
            for key in set(tags):
                counts[key] = counts.get(key, 0) + 1
    logger.info(
        "Album tags: %s tagged release groups, %s artists",
        f"{tagged:,}",
        f"{len(tags_by_artist):,}",
    )
    return tags_by_artist


class DiscogsStyles(NamedTuple):
    """Per Discogs artist id: genre/style key -> number of masters carrying it."""

    by_id: dict[str, dict[str, int]]
    names: dict[str, str]
    source: str


def read_discogs_masters(path: Path, wanted: set[str], source: str) -> DiscogsStyles:
    """Genres and styles of Discogs masters, counted per Discogs artist in ``wanted``."""
    by_id: dict[str, dict[str, int]] = {}
    names: dict[str, str] = {}
    with gzip.open(path, "rb") as handle:
        events = ElementTree.iterparse(handle, events=("start", "end"))
        _, root = next(events)
        for event, element in events:
            if event != "end" or element.tag != "master":
                continue
            ids = {
                node.text
                for node in element.findall("./artists/artist/id")
                if node.text and node.text in wanted
            }
            styles = set()
            if ids:
                for node in element.findall("./genres/genre") + element.findall("./styles/style"):
                    if node.text and node.text.strip():
                        key = normalize_tag(node.text)
                        styles.add(key)
                        names.setdefault(key, node.text.strip())
            root.clear()  # drop finished masters, so memory stays flat
            for discogs_id in ids:
                counts = by_id.setdefault(discogs_id, {})
                for key in styles:
                    counts[key] = counts.get(key, 0) + 1
    logger.info("Discogs styles: %s linked Discogs artists", f"{len(by_id):,}")
    return DiscogsStyles(by_id, names, source)


def save_discogs_styles(path: Path, styles: DiscogsStyles) -> None:
    """Keep the styles for a later run (the workflow caches this file), in case
    Discogs refuses that run's download."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".partial")
    with gzip.open(temp, "wb", compresslevel=6) as handle:
        handle.write(orjson.dumps(styles._asdict()))
    temp.replace(path)
    logger.info("Saved Discogs styles to %s (%.1f MB)", path, path.stat().st_size / 1e6)


def load_discogs_styles(path: Path) -> DiscogsStyles:
    with gzip.open(path, "rb") as handle:
        data = orjson.loads(handle.read())
    return DiscogsStyles(data["by_id"], data["names"], data["source"])


def discogs_styles(
    styles: DiscogsStyles,
    links: dict[str, list[str]],
    names: dict[str, str],
    genres: set[str],
) -> dict[str, dict[str, int]]:
    """Discogs styles counted per linked MusicBrainz artist (all of them are music tags)."""
    for key, name in styles.names.items():
        names.setdefault(key, name)
    by_artist: dict[str, dict[str, int]] = {}
    for discogs_id, counts in styles.by_id.items():
        genres.update(counts)
        for artist_id in links.get(discogs_id, ()):
            merged = by_artist.setdefault(artist_id, {})
            for key, count in counts.items():
                merged[key] = merged.get(key, 0) + count
    logger.info("Discogs styles: %s MusicBrainz artists", f"{len(by_artist):,}")
    return by_artist


def enrich(record: ArtistRecord, extra: ExtraTags) -> ArtistRecord:
    """The record with album tags and Discogs styles added below its own tags."""
    albums = extra.albums.get(record.artist_id)
    discogs = extra.discogs.get(record.artist_id)
    if not albums and not discogs:
        return record
    tag_weights = dict(record.tag_weights)
    tag_names = dict(record.tag_names)
    genre_weights = dict(record.genre_weights)
    added: dict[str, float] = {}
    for counts in (albums or {}, discogs or {}):
        for key, count in counts.items():
            added[key] = added.get(key, 0.0) + count * EXTRA_WEIGHT
    for key, weight in added.items():
        weight = min(weight, EXTRA_CAP)
        tag_weights[key] = tag_weights.get(key, 0.0) + weight
        tag_names.setdefault(key, extra.names.get(key, key))
        if key in extra.genres:
            genre_weights[key] = genre_weights.get(key, 0.0) + weight * EXTRA_GENRE_WEIGHT
    return record._replace(tag_weights=tag_weights, tag_names=tag_names, genre_weights=genre_weights)
