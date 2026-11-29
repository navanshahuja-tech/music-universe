"""Match announced festival lineups to artists on the map.

Reads festivals/lineups_2027.json (names as announced on official lineup pages),
festivals/overrides.json and web/public/map_points.json, and writes
web/public/festivals.json for the frontend's festival filter.

Matching: names are normalised (accents stripped, case folded, "&" -> "and",
punctuation dropped; a leading "the" and "feat./ft. ..." credits are optional).
When several map artists share a normalised name, the metal, then punk, then rock
family wins, then the higher popularity. Overrides (normalised name -> MusicBrainz
id, or null to force "not on the map") always win.
"""

from __future__ import annotations

import argparse
import logging
import re
import unicodedata
from collections import defaultdict
from pathlib import Path
from typing import Any, Optional

import orjson

logging.basicConfig(level=logging.INFO, format="%(message)s")
logger = logging.getLogger(__name__)

FAMILY_PREFERENCE = {"metal": 0, "punk": 1, "rock": 2}
FEATURING = re.compile(r"\s+(?:feat\.?|ft\.?|featuring)\s+.*$", re.IGNORECASE)


def normalize_name(value: str) -> str:
    """Accent-, case- and punctuation-insensitive form of an artist name."""
    decomposed = unicodedata.normalize("NFKD", value)
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    folded = stripped.casefold().replace("&", " and ")
    folded = re.sub(r"[’'`.]", "", folded)  # "U.D.O." -> "udo", "Maple's" -> "maples"
    return " ".join(re.sub(r"[^\w]+", " ", folded, flags=re.UNICODE).split())


def name_variants(name: str) -> list[str]:
    """Keys to try, most specific first."""
    variants: list[str] = []

    def add(value: str) -> None:
        key = normalize_name(value)
        if key and key not in variants:
            variants.append(key)

    add(name)
    without_feat = FEATURING.sub("", name)
    add(without_feat)
    for value in list(variants):
        if value.startswith("the "):
            add(value[4:])
        else:
            add("the " + value)
    return variants


def build_index(points: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    index: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for point in points:
        index[normalize_name(point["name"])].append(point)
    return index


def pick(candidates: list[dict[str, Any]]) -> dict[str, Any]:
    return min(
        candidates,
        key=lambda point: (FAMILY_PREFERENCE.get(point.get("f", ""), 9), -point.get("p", 0)),
    )


def match_festival(
    festival: dict[str, Any],
    index: dict[str, list[dict[str, Any]]],
    points_by_id: dict[str, dict[str, Any]],
    overrides: dict[str, Optional[str]],
) -> dict[str, Any]:
    matched: list[str] = []
    unmatched: list[str] = []
    ambiguous: list[str] = []
    for name in festival["bands"]:
        key = normalize_name(name)
        if key in overrides:
            artist_id = overrides[key]
            if artist_id and artist_id in points_by_id:
                if artist_id not in matched:
                    matched.append(artist_id)
            else:
                unmatched.append(name)
            continue
        candidates: list[dict[str, Any]] = []
        for variant in name_variants(name):
            candidates = index.get(variant, [])
            if candidates:
                break
        if not candidates:
            unmatched.append(name)
            continue
        chosen = pick(candidates)
        if len(candidates) > 1:
            ambiguous.append(
                f"{name} -> {chosen['name']} [{chosen.get('f')}, p={chosen.get('p')}] "
                f"(of {len(candidates)})"
            )
        if chosen["id"] not in matched:
            matched.append(chosen["id"])

    logger.info(
        "%-22s %3d announced, %3d on the map, %3d not on the map",
        festival["name"],
        len(festival["bands"]),
        len(matched),
        len(unmatched),
    )
    for line in ambiguous:
        logger.info("    ambiguous: %s", line)
    if unmatched:
        logger.info("    not on the map: %s", ", ".join(unmatched))

    return {
        "id": festival["id"],
        "name": festival["name"],
        "edition": festival["edition"],
        "dates": festival["dates"],
        "location": festival["location"],
        "url": festival["sourceUrl"],
        "updated": festival["fetchedAt"],
        "announced": len(festival["bands"]),
        "artists": matched,
        "unmatched": unmatched,
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--lineups", type=Path, default=Path("festivals/lineups_2027.json"))
    parser.add_argument("--overrides", type=Path, default=Path("festivals/overrides.json"))
    parser.add_argument("--points", type=Path, default=Path("web/public/map_points.json"))
    parser.add_argument("--output", type=Path, default=Path("web/public/festivals.json"))
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    points = orjson.loads(args.points.read_bytes())
    lineups = orjson.loads(args.lineups.read_bytes())
    raw_overrides = orjson.loads(args.overrides.read_bytes()) if args.overrides.is_file() else {}
    overrides = {normalize_name(name): artist_id for name, artist_id in raw_overrides.items()}

    index = build_index(points)
    points_by_id = {point["id"]: point for point in points}
    festivals = [match_festival(f, index, points_by_id, overrides) for f in lineups]

    args.output.write_bytes(orjson.dumps(festivals))
    logger.info("Wrote %s (%s bytes)", args.output, args.output.stat().st_size)


if __name__ == "__main__":
    main()
