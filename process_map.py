"""Convert the Last.fm SQLite cache into a two-dimensional music map."""

from __future__ import annotations

import argparse
import json
import logging
import re
import sqlite3
from pathlib import Path
from typing import Any

import numpy as np
import umap
from sklearn.feature_extraction import DictVectorizer
from sklearn.feature_extraction.text import TfidfTransformer

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger(__name__)

NOISY_TAGS = {
    "seen live",
    "favorites",
    "favorite",
    "my favorite",
    "awesome",
    "albums i own",
}
UNDER_LISTENERS = re.compile(r"^under\s+\d+\s+listeners?$")


def normalize_tag(value: str) -> str:
    return " ".join(value.casefold().split())


def valid_tags(tags: list[dict[str, Any]], artist_name: str) -> list[dict[str, Any]]:
    artist_key = normalize_tag(artist_name)
    result: list[dict[str, Any]] = []
    seen: set[str] = set()
    for tag in tags:
        name = str(tag.get("name", "")).strip()
        key = normalize_tag(name)
        if not key or key in seen or key == artist_key:
            continue
        if key in NOISY_TAGS or UNDER_LISTENERS.fullmatch(key):
            continue
        seen.add(key)
        result.append({"name": name, "count": max(0, _to_int(tag.get("count")))})
    return result


def _to_int(value: Any) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def load_artists(cache_path: Path) -> list[dict[str, Any]]:
    with sqlite3.connect(cache_path) as connection:
        rows = connection.execute(
            "SELECT id, name, listeners, url, tags_json FROM artists ORDER BY name COLLATE NOCASE"
        ).fetchall()
    return [
        {
            "id": str(row[0]),
            "name": str(row[1]),
            "listeners": _to_int(row[2]),
            "url": str(row[3]),
            "tags": json.loads(row[4]),
        }
        for row in rows
    ]


def normalize_coordinates(coordinates: np.ndarray) -> np.ndarray:
    normalized = np.zeros_like(coordinates, dtype=float)
    for axis in range(coordinates.shape[1]):
        minimum = float(np.min(coordinates[:, axis]))
        maximum = float(np.max(coordinates[:, axis]))
        if maximum > minimum:
            normalized[:, axis] = (
                (coordinates[:, axis] - minimum) / (maximum - minimum) * 2000.0
            ) - 1000.0
    return np.round(normalized, 2)


def build_map(artists: list[dict[str, Any]]) -> list[dict[str, Any]]:
    eligible: list[tuple[dict[str, Any], list[dict[str, Any]]]] = []
    for artist in artists:
        tags = valid_tags(artist["tags"], artist["name"])
        if len(tags) >= 3:
            eligible.append((artist, tags))

    if len(eligible) < 2:
        raise ValueError(
            f"UMAP needs at least 2 artists with 3 valid tags; found {len(eligible)}"
        )

    vectorizer = DictVectorizer()
    weighted_counts = [
        {
            normalize_tag(tag["name"]): max(float(tag["count"]), 1.0)
            for tag in tags
        }
        for _, tags in eligible
    ]
    count_matrix = vectorizer.fit_transform(weighted_counts)
    tfidf_matrix = TfidfTransformer().fit_transform(count_matrix)

    logger.info("Running UMAP for %s artists across %s tags", *tfidf_matrix.shape)
    reducer = umap.UMAP(
        n_components=2,
        metric="cosine",
        n_neighbors=15,
        min_dist=0.1,
        random_state=42,
    )
    coordinates = normalize_coordinates(reducer.fit_transform(tfidf_matrix))

    output: list[dict[str, Any]] = []
    for (artist, tags), (x, y) in zip(eligible, coordinates):
        ranked_tags = sorted(
            tags,
            key=lambda tag: (-_to_int(tag["count"]), normalize_tag(tag["name"])),
        )
        output.append(
            {
                "id": artist["id"],
                "name": artist["name"],
                "x": float(x),
                "y": float(y),
                "primary_genre": ranked_tags[0]["name"],
                "tags": [tag["name"] for tag in ranked_tags[:5]],
                "listeners": artist["listeners"],
                "url": artist["url"],
            }
        )
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", default="cache.db", help="SQLite cache path")
    parser.add_argument("--output", default="bands.json", help="JSON output path")
    args = parser.parse_args()

    artists = load_artists(Path(args.cache))
    bands = build_map(artists)
    with Path(args.output).open("w", encoding="utf-8") as output_file:
        json.dump(bands, output_file, ensure_ascii=False, separators=(",", ":"))
    logger.info("Wrote %s artists to %s", len(bands), args.output)


if __name__ == "__main__":
    main()
