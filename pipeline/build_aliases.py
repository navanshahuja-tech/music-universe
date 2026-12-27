"""English spellings for the names on the map that are written in another script.

MusicBrainz lists "Пётр Ильич Чайковский" under that name, so someone typing
"Tchaikovsky" would not find it. This reads the sort names and aliases from the
MusicBrainz artist dump and writes web/public/map_aliases.json,

    {artist id: [name to show, other spellings ...]}

for search. Artists already spelled in Latin letters are left out.

    python pipeline/build_aliases.py --dump output/artist.tar.xz
"""

from __future__ import annotations

import argparse
import json
import sys
import unicodedata
from collections.abc import Mapping
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
PUBLIC = ROOT / "web" / "public"
MAX_SPELLINGS = 5


def is_latin(char: str) -> bool:
    return "LATIN" in unicodedata.name(char, "")


def needs_spelling(name: str) -> bool:
    """True when the name has a letter of another script."""
    return any(char.isalpha() and not is_latin(char) for char in name)


def is_latin_name(name: str) -> bool:
    return any(char.isalpha() for char in name) and not needs_spelling(name)


def fold(name: str) -> str:
    """Case, accents and punctuation aside, for spotting repeats."""
    plain = unicodedata.normalize("NFKD", name).casefold()
    return "".join(char for char in plain if char.isalnum())


def spellings(artist: Mapping[str, Any]) -> list[str]:
    """Latin spellings of an artist's name, the best one to show first."""
    ranked: list[tuple[int, str]] = []
    for alias in artist.get("aliases") or []:
        # A legal name is not what the artist is known as.
        if not isinstance(alias, dict) or alias.get("type") == "Legal name":
            continue
        name = str(alias.get("name") or "").strip()
        english = str(alias.get("locale") or "").startswith("en")
        if alias.get("type") == "Search hint":
            rank = 5
        elif english:
            rank = 0 if alias.get("primary") else 2
        else:
            rank = 4
        ranked.append((rank, name))
    sort_name = str(artist.get("sort-name") or "").strip()
    family, comma, given = sort_name.partition(", ")
    if comma and artist.get("type") == "Person" and "," not in given:
        # Both orders: "Hikaru Utada" and "Utada Hikaru".
        ranked += [(1, f"{given} {family}"), (3, f"{family} {given}")]
    else:
        ranked.append((1, sort_name))
    result: list[str] = []
    seen: set[str] = set()
    for _, name in sorted(ranked, key=lambda item: item[0]):
        key = fold(name)
        if is_latin_name(name) and key and key not in seen:
            seen.add(key)
            result.append(name)
    return result[:MAX_SPELLINGS]


def main() -> None:
    from build_musicbrainz_map import stream_dump

    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dump", type=Path, required=True, help="MusicBrainz artist.tar.xz")
    parser.add_argument("--output", type=Path, default=PUBLIC / "map_aliases.json")
    args = parser.parse_args()
    points = json.loads((PUBLIC / "map_points.json").read_text(encoding="utf-8"))
    wanted = [point["id"] for point in points if needs_spelling(point["name"])]
    missing = set(wanted)
    found: dict[str, list[str]] = {}
    for artist in stream_dump(args.dump):
        artist_id = artist.get("id")
        if artist_id in missing:
            missing.discard(artist_id)
            names = spellings(artist)
            if names:
                found[artist_id] = names
            if not missing:
                break
    if len(found) < len(wanted) / 2:
        raise SystemExit(f"Only {len(found)} of {len(wanted)} names got a spelling: keeping the old file")
    ordered = {artist_id: found[artist_id] for artist_id in wanted if artist_id in found}
    args.output.write_text(
        json.dumps(ordered, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
    )
    print(f"{len(ordered):,} of {len(wanted):,} names in other scripts have an English spelling")


if __name__ == "__main__":
    main()
