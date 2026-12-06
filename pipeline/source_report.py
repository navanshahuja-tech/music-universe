"""Report: how many artists would have enough music tags to place on the map if their
tags came from more sources than the artist's own MusicBrainz tags.

Sources, all free to download and reuse:
* MusicBrainz artist tags and genres (what the map uses today), artist.tar.xz.
* MusicBrainz release-group (album, EP, single) tags and genres, credited to the
  release group's artists, release-group.tar.xz (~1 GB).
* Discogs genres and styles of master releases (CC0 monthly dump, masters.xml.gz,
  ~600 MB), credited to MusicBrainz artists through their Discogs URL relationship.

It writes a Markdown table to stdout and, on GitHub Actions, to the run summary.
It changes nothing: no map file, no database.

    python pipeline/source_report.py                      # download the latest dumps
    python pipeline/source_report.py --artist A.tar.xz --release-group RG.tar.xz \\
        --discogs-masters M.xml.gz                        # local files
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import logging
import os
import re
import sys
import tarfile
import tempfile
import time
from collections import Counter
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from xml.etree import ElementTree

import orjson
import requests

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from build_musicbrainz_map import (
    MIN_TAG_ARTISTS,
    extract_artist,
    is_noisy_tag,
    normalize_tag,
    parse_count,
    tag_family,
)

logger = logging.getLogger("source_report")

DUMP_BASE = "https://data.metabrainz.org/pub/musicbrainz/data/json-dumps"
DISCOGS_DOWNLOAD = "https://data.discogs.com/?download=data%2F{year}%2Fdiscogs_{date}_masters.xml.gz"
USER_AGENT = "MyMusicUniverse-sync/1.0 (+https://www.mymusicuniverse.com)"
CHUNK = 8 * 1024 * 1024
DISCOGS_ARTIST = re.compile(r"discogs\.com/(?:[a-z]{2}/)?artist/(\d+)")
# The bar under study: at least this many distinct music tags.
BAR = 3
STACK = 20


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


def latest_discogs_masters(session: requests.Session) -> str:
    """URL of the newest monthly discogs_YYYYMM01_masters.xml.gz (tries the last 4 months)."""
    today = dt.datetime.now(dt.UTC).date()
    for back in range(4):
        month = (today.month - 1 - back) % 12 + 1
        year = today.year + (today.month - 1 - back) // 12
        url = DISCOGS_DOWNLOAD.format(year=year, date=f"{year}{month:02d}01")
        try:
            with session.get(url, stream=True, timeout=60) as response:
                start = next(response.iter_content(2), b"") if response.ok else b""
                found = start == b"\x1f\x8b"  # gzip
                logger.info(
                    "Discogs %s: HTTP %s, %s, gzip=%s",
                    url,
                    response.status_code,
                    response.headers.get("Content-Type"),
                    found,
                )
        except requests.RequestException as error:
            logger.info("Discogs %s: %s", url, error)
            found = False
        if found:
            return url
    raise SystemExit("No Discogs masters dump found for the last 4 months")


def stream_tar_jsonl(path: Path, member_name: str) -> Iterator[dict[str, Any]]:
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


def tag_entries(entity: dict[str, Any]) -> Iterator[tuple[str, float, bool]]:
    """(normalised tag, votes, is curated genre) for an entity's genres and tags."""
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
            yield normalize_tag(name), count, is_genre


class Artist:
    __slots__ = ("albums", "discogs_ids", "own", "popularity", "styles")

    def __init__(self, popularity: int, own: frozenset[str]):
        self.popularity = popularity
        self.own = own
        self.albums: set[str] = set()
        self.discogs_ids: set[str] = set()
        self.styles: set[str] = set()


def main() -> None:
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s"
    )
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--artist", type=Path)
    parser.add_argument("--release-group", type=Path)
    parser.add_argument("--discogs-masters", type=Path)
    args = parser.parse_args()

    session = requests.Session()
    session.headers["User-Agent"] = USER_AGENT
    work = Path(tempfile.mkdtemp(prefix="mu-report-"))
    dump = None
    if not (args.artist and args.release_group):
        dump = session.get(f"{DUMP_BASE}/LATEST", timeout=60).text.strip()

    masters_url = None if args.discogs_masters else latest_discogs_masters(session)
    if masters_url:
        logger.info("Discogs masters: %s", masters_url)
    genres: set[str] = set()

    # 1. Artists: own tags, popularity, Discogs ids. Every artist that passes the
    #    non-artist filters counts, tagged or not.
    artist_path = args.artist or download(
        session, f"{DUMP_BASE}/{dump}/artist.tar.xz", work / "artist.tar.xz"
    )
    artists: dict[str, Artist] = {}
    discogs_to_mb: dict[str, list[str]] = {}
    for entity in stream_tar_jsonl(artist_path, "mbdump/artist"):
        record = extract_artist(entity, 0)
        if record is None:
            continue
        genres.update(record.genre_weights)
        artist = Artist(record.popularity, frozenset(record.tag_weights))
        artists[record.artist_id] = artist
        for relation in entity.get("relations") or []:
            if not isinstance(relation, dict) or relation.get("type") != "discogs":
                continue
            match = DISCOGS_ARTIST.search(
                str((relation.get("url") or {}).get("resource") or "")
            )
            if match:
                artist.discogs_ids.add(match.group(1))
                discogs_to_mb.setdefault(match.group(1), []).append(record.artist_id)
    if not args.artist:
        artist_path.unlink()
    logger.info(
        "Artists: %s, with a Discogs link: %s",
        f"{len(artists):,}",
        f"{sum(bool(a.discogs_ids) for a in artists.values()):,}",
    )

    # 2. Release groups: their tags count for every credited artist.
    rg_path = args.release_group or download(
        session,
        f"{DUMP_BASE}/{dump}/release-group.tar.xz",
        work / "release-group.tar.xz",
    )
    tagged_groups = 0
    for group in stream_tar_jsonl(rg_path, "mbdump/release-group"):
        tags = [(key, is_genre) for key, _, is_genre in tag_entries(group) if key]
        if not tags:
            continue
        tagged_groups += 1
        credits = group.get("artist-credit") or []
        for credit in credits:
            artist = artists.get(
                str(((credit or {}).get("artist") or {}).get("id") or "")
            )
            if artist is None:
                continue
            for key, is_genre in tags:
                if is_noisy_tag(key, ""):
                    continue
                artist.albums.add(key)
                if is_genre:
                    genres.add(key)
    if not args.release_group:
        rg_path.unlink()
    logger.info("Release groups with tags: %s", f"{tagged_groups:,}")

    # 3. Discogs masters: genres and styles count for linked MusicBrainz artists.
    masters_path = args.discogs_masters or download(
        session, masters_url, work / "masters.xml.gz"
    )
    discogs_styles: dict[str, set[str]] = {}
    discogs_vocabulary: set[str] = set()
    with gzip.open(masters_path, "rb") as handle:
        events = ElementTree.iterparse(handle, events=("start", "end"))
        _, root = next(events)
        for event, element in events:
            if event != "end" or element.tag != "master":
                continue
            ids = [
                node.text
                for node in element.findall("./artists/artist/id")
                if node.text
            ]
            styles = {
                normalize_tag(node.text)
                for node in element.findall("./genres/genre")
                + element.findall("./styles/style")
                if node.text
            }
            for discogs_id in ids:
                if discogs_id in discogs_to_mb and styles:
                    discogs_styles.setdefault(discogs_id, set()).update(styles)
            discogs_vocabulary.update(styles)
            root.clear()  # drop finished masters, so memory stays flat
    if not args.discogs_masters:
        masters_path.unlink()
    for discogs_id, styles in discogs_styles.items():
        for mb_id in discogs_to_mb[discogs_id]:
            artists[mb_id].styles |= styles
    logger.info("Linked Discogs artists with styles: %s", f"{len(discogs_styles):,}")

    # A music tag: a curated MusicBrainz genre, a genre-family match, or a Discogs
    # genre/style, used by at least MIN_TAG_ARTISTS artists across all sources.
    def is_music(key: str) -> bool:
        return key in genres or key in discogs_vocabulary or tag_family(key) is not None

    sources = {
        "Artist tags (today)": lambda a: a.own,
        "+ album tags": lambda a: a.own | a.albums,
        "+ Discogs styles": lambda a: a.own | a.styles,
        "+ album tags + Discogs": lambda a: a.own | a.albums | a.styles,
    }
    frequency: Counter[str] = Counter()
    for artist in artists.values():
        frequency.update(artist.own | artist.albums | artist.styles)
    music = {
        key
        for key, count in frequency.items()
        if count >= MIN_TAG_ARTISTS and is_music(key)
    }

    lines = [
        (
            f"MusicBrainz dump `{dump or artist_path.name}`; {len(artists):,} artists after the non-artist filters, "
            f"{sum(bool(a.discogs_ids) for a in artists.values()):,} linked to Discogs, "
            f"{sum(bool(a.styles) for a in artists.values()):,} with Discogs styles, "
            f"{sum(bool(a.albums) for a in artists.values()):,} with tagged albums."
        ),
        "",
        f"| Tags from | Artists with ≥ {BAR} music tags | …of them with popularity > 0 | In stacks of {STACK}+ identical profiles | Largest stack |",
        "| --- | ---: | ---: | ---: | ---: |",
    ]
    for label, tags_of in sources.items():
        profiles = Counter()
        passing = 0
        popular = 0
        chosen: list[frozenset[str]] = []
        for artist in artists.values():
            profile = frozenset(tags_of(artist) & music)
            if len(profile) < BAR:
                continue
            passing += 1
            popular += artist.popularity > 0
            chosen.append(profile)
        profiles.update(chosen)
        stacked = sum(size for size in profiles.values() if size >= STACK)
        largest = max(profiles.values(), default=0)
        lines.append(
            f"| {label} | {passing:,} | {popular:,} | {stacked:,} | {largest:,} |"
        )
    lines += [
        "",
        (
            "Popularity is today's spam-filtered count of MusicBrainz tag and rating votes; "
            "artists with none can't be ranked by it yet."
        ),
    ]
    report = "\n".join(lines) + "\n"
    print(report)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write("## Tag sources report\n\n" + report)


if __name__ == "__main__":
    main()
