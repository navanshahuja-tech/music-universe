"""Fetch and cache diverse Last.fm artist data."""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sqlite3
import time
from dataclasses import dataclass
from typing import Any

import requests
from dotenv import load_dotenv
from tqdm import tqdm

API_URL = "https://ws.audioscrobbler.com/2.0/"
GENRE_TAGS = (
    "rock",
    "pop",
    "hip-hop",
    "electronic",
    "indie",
    "metal",
    "jazz",
    "folk",
    "punk",
    "soul",
    "classical",
    "country",
    "reggae",
    "ambient",
    "blues",
    "experimental",
    "shoegaze",
    "funk",
    "world",
    "soundtrack",
)
REQUEST_INTERVAL = 0.25
MAX_ATTEMPTS = 5

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class ArtistCandidate:
    name: str
    mbid: str
    listeners: int
    url: str

    @property
    def artist_id(self) -> str:
        return self.mbid or slugify(self.name)


def slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.casefold()).strip("-")
    return slug or "unknown-artist"


class LastFmClient:
    """Small synchronous client that paces all requests and retries transient failures."""

    def __init__(self, api_key: str) -> None:
        self.api_key = api_key
        self.session = requests.Session()
        self.last_request_at = 0.0

    def get(self, method: str, **params: str | int) -> dict[str, Any]:
        request_params: dict[str, str | int] = {
            "method": method,
            "api_key": self.api_key,
            "format": "json",
            **params,
        }

        for attempt in range(MAX_ATTEMPTS):
            elapsed = time.monotonic() - self.last_request_at
            if elapsed < REQUEST_INTERVAL:
                time.sleep(REQUEST_INTERVAL - elapsed)
            self.last_request_at = time.monotonic()

            try:
                response = self.session.get(API_URL, params=request_params, timeout=30)
            except requests.RequestException:
                if attempt == MAX_ATTEMPTS - 1:
                    raise
                delay = min(2**attempt, 30)
                logger.warning("Network error for %s; retrying in %ss", method, delay)
                time.sleep(delay)
                continue

            if response.status_code == 429 or response.status_code >= 500:
                if attempt == MAX_ATTEMPTS - 1:
                    response.raise_for_status()
                delay = min(2**attempt, 30)
                logger.warning(
                    "Last.fm returned HTTP %s for %s; retrying in %ss",
                    response.status_code,
                    method,
                    delay,
                )
                time.sleep(delay)
                continue

            response.raise_for_status()
            payload = response.json()
            if "error" in payload:
                error_code = str(payload["error"])
                if error_code == "29" and attempt < MAX_ATTEMPTS - 1:
                    delay = min(2**attempt, 30)
                    logger.warning("Last.fm rate limit reached; retrying in %ss", delay)
                    time.sleep(delay)
                    continue
                raise RuntimeError(
                    f"Last.fm API error {error_code}: {payload.get('message', 'unknown error')}"
                )
            return payload

        raise RuntimeError(f"Unable to complete Last.fm request: {method}")


def initialize_cache(connection: sqlite3.Connection) -> None:
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS artists (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            listeners INTEGER NOT NULL,
            url TEXT NOT NULL,
            tags_json TEXT NOT NULL,
            fetched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    connection.commit()


def cached_count(connection: sqlite3.Connection) -> int:
    row = connection.execute("SELECT COUNT(*) FROM artists").fetchone()
    return int(row[0])


def cached_ids(connection: sqlite3.Connection) -> set[str]:
    return {str(row[0]) for row in connection.execute("SELECT id FROM artists")}


def _as_list(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    return [value] if value else []


def discover_candidates(client: LastFmClient, needed: int) -> list[ArtistCandidate]:
    """Sample each genre tag in rounds to avoid a chart dominated by one style."""
    candidates: list[ArtistCandidate] = []
    seen: set[str] = set()
    page = 1
    target = max(needed * 2, needed)

    while len(candidates) < target and page <= 10:
        genre_candidates: list[list[ArtistCandidate]] = []
        for tag in GENRE_TAGS:
            payload = client.get(
                "tag.getTopArtists",
                tag=tag,
                limit=100,
                page=page,
            )
            raw_artists = payload.get("topartists", {}).get("artist", [])
            pool: list[ArtistCandidate] = []
            for artist in _as_list(raw_artists):
                name = str(artist.get("name", "")).strip()
                if not name:
                    continue
                mbid = str(artist.get("mbid") or "").strip()
                candidate = ArtistCandidate(
                    name=name,
                    mbid=mbid,
                    listeners=_to_int(artist.get("listeners")),
                    url=str(artist.get("url") or ""),
                )
                if candidate.artist_id not in seen:
                    seen.add(candidate.artist_id)
                    pool.append(candidate)
            genre_candidates.append(pool)

        for index in range(max((len(pool) for pool in genre_candidates), default=0)):
            for pool in genre_candidates:
                if index < len(pool):
                    candidates.append(pool[index])
                    if len(candidates) >= target:
                        break
            if len(candidates) >= target:
                break
        page += 1
    return candidates


def _to_int(value: Any) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def fetch_artist_tags(client: LastFmClient, artist: ArtistCandidate) -> list[dict[str, Any]]:
    payload = client.get(
        "artist.getTopTags",
        artist=artist.name,
        autocorrect=1,
    )
    raw_tags = payload.get("toptags", {}).get("tag", [])
    tags: list[dict[str, Any]] = []
    for tag in _as_list(raw_tags):
        name = str(tag.get("name", "")).strip()
        if name:
            tags.append({"name": name, "count": _to_int(tag.get("count"))})
        if len(tags) == 20:
            break
    return tags


def fetch_artist_info(client: LastFmClient, artist_name: str) -> tuple[int, str]:
    payload = client.get("artist.getInfo", artist=artist_name, autocorrect=1)
    artist = payload.get("artist", {})
    listeners = _to_int(artist.get("stats", {}).get("listeners"))
    url = str(artist.get("url") or "")
    return listeners, url


def save_artist(
    connection: sqlite3.Connection,
    artist: ArtistCandidate,
    tags: list[dict[str, Any]],
    listeners: int,
    url: str,
) -> None:
    connection.execute(
        """
        INSERT OR IGNORE INTO artists (id, name, listeners, url, tags_json)
        VALUES (?, ?, ?, ?, ?)
        """,
        (
            artist.artist_id,
            artist.name,
            listeners,
            url,
            json.dumps(tags, ensure_ascii=False),
        ),
    )
    connection.commit()


def backfill_metadata(connection: sqlite3.Connection, client: LastFmClient) -> None:
    rows = connection.execute(
        "SELECT id, name, listeners, url FROM artists WHERE listeners = 0 OR url = ''"
    ).fetchall()
    for artist_id, name, current_listeners, current_url in tqdm(
        rows, desc="Filling cached artist metadata"
    ):
        try:
            listeners, url = fetch_artist_info(client, str(name))
        except (requests.RequestException, RuntimeError, ValueError) as error:
            logger.warning("Could not refresh metadata for %s: %s", name, error)
            continue
        connection.execute(
            "UPDATE artists SET listeners = ?, url = ? WHERE id = ?",
            (
                listeners or _to_int(current_listeners),
                url or str(current_url),
                str(artist_id),
            ),
        )
        connection.commit()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=2000, help="Number of artists to cache")
    parser.add_argument("--cache", default="cache.db", help="SQLite cache path")
    args = parser.parse_args()
    if args.limit < 1:
        parser.error("--limit must be at least 1")

    load_dotenv()
    api_key = os.getenv("LASTFM_API_KEY", "").strip()
    if not api_key or api_key == "your_lastfm_api_key_here":
        raise SystemExit("Set LASTFM_API_KEY in .env before running this script.")

    client = LastFmClient(api_key)
    with sqlite3.connect(args.cache) as connection:
        initialize_cache(connection)
        backfill_metadata(connection, client)
        existing = cached_count(connection)
        if existing >= args.limit:
            logger.info("Cache already contains %s artists (limit %s)", existing, args.limit)
            return

        needed = args.limit - existing
        logger.info("Discovering genre-balanced candidates; need %s more artists", needed)
        candidates = discover_candidates(client, needed)
        known_ids = cached_ids(connection)
        added = 0
        for artist in tqdm(candidates, desc="Fetching artist tags"):
            if artist.artist_id in known_ids:
                continue
            try:
                tags = fetch_artist_tags(client, artist)
            except (requests.RequestException, RuntimeError, ValueError) as error:
                logger.warning("Skipping %s after API failure: %s", artist.name, error)
                continue
            listeners, url = artist.listeners, artist.url
            if not listeners or not url:
                try:
                    info_listeners, info_url = fetch_artist_info(client, artist.name)
                    listeners = info_listeners or listeners
                    url = info_url or url
                except (requests.RequestException, RuntimeError, ValueError) as error:
                    logger.warning("Could not fetch metadata for %s: %s", artist.name, error)
            save_artist(connection, artist, tags, listeners, url)
            known_ids.add(artist.artist_id)
            added += 1
            if cached_count(connection) >= args.limit:
                break

        logger.info(
            "Cached %s new artists; total cache size is %s (requested %s)",
            added,
            cached_count(connection),
            args.limit,
        )


if __name__ == "__main__":
    main()
