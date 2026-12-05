"""Remove non-artist entries from the published map files without a full rebuild.

Applies artist_filters.is_non_artist (MusicBrainz special-purpose entries
and non-music genres) to web/public/map_points.json, drops the same entries from
map_points_sphere.json (kept in step by index), and optionally from
output/bands_metadata.csv. Prints the SQL that removes them from Supabase.
With --cache (the pipeline's output/artist_candidates.jsonl.gz) it also checks each
artist's MusicBrainz tags, as the pipeline does; without it only the main genre.

    python prune_map.py --cache output/artist_candidates.jsonl.gz --dry-run
    python prune_map.py --cache output/artist_candidates.jsonl.gz
"""

from __future__ import annotations

import argparse
import csv
import gzip
import json
import sys
from pathlib import Path

from artist_filters import is_non_artist, normalize_tag

PUBLIC = Path("web/public")


def dumps(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def read_tag_votes(cache: Path, ids: set[str]) -> dict[str, dict[str, float]]:
    """Votes per normalised tag (max over genre and tag entries), as the pipeline counts."""
    votes: dict[str, dict[str, float]] = {}
    with gzip.open(cache, "rt", encoding="utf-8") as lines:
        for line in lines:
            artist = json.loads(line)
            if artist.get("id") not in ids:
                continue
            counts: dict[str, float] = {}
            for entry in (artist.get("genres") or []) + (artist.get("tags") or []):
                try:
                    count = float(entry.get("count") or 0)
                except (TypeError, ValueError):
                    continue
                if count <= 0:
                    continue
                key = normalize_tag(str(entry.get("name") or ""))
                counts[key] = max(counts.get(key, 0.0), count)
            votes[artist["id"]] = counts
    return votes


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--points", type=Path, default=PUBLIC / "map_points.json")
    parser.add_argument("--sphere", type=Path, default=PUBLIC / "map_points_sphere.json")
    parser.add_argument("--csv", type=Path, default=Path("output/bands_metadata.csv"))
    parser.add_argument("--cache", type=Path, help="artist_candidates.jsonl.gz, for the tag check")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    points = json.loads(args.points.read_text(encoding="utf-8"))
    sphere = json.loads(args.sphere.read_text(encoding="utf-8"))
    if (
        sphere["count"] != len(points)
        or sphere["first"] != points[0]["id"]
        or sphere["last"] != points[-1]["id"]
        or len(sphere["lonLat"]) != 2 * len(points)
    ):
        raise SystemExit("map_points_sphere.json does not match map_points.json")

    tag_votes = read_tag_votes(args.cache, {p["id"] for p in points}) if args.cache else {}
    keep = [
        not is_non_artist(p["id"], p["name"], p.get("g") or "", tag_votes.get(p["id"]))
        for p in points
    ]
    removed = [p for p, kept in zip(points, keep) if not kept]
    for point in removed:
        print(f"remove {point['id']}  {point['name']}  [{point.get('g')}]", file=sys.stderr)
    print(f"{len(removed)} of {len(points)} entries removed", file=sys.stderr)
    if args.dry_run or not removed:
        return

    kept_points = [p for p, kept in zip(points, keep) if kept]
    lon_lat = sphere["lonLat"]
    kept_lon_lat = [
        value
        for index, kept in enumerate(keep)
        if kept
        for value in (lon_lat[2 * index], lon_lat[2 * index + 1])
    ]
    sphere.update(
        count=len(kept_points),
        first=kept_points[0]["id"],
        last=kept_points[-1]["id"],
        lonLat=kept_lon_lat,
    )
    args.points.write_text(dumps(kept_points), encoding="utf-8")
    args.sphere.write_text(dumps(sphere), encoding="utf-8")

    removed_ids = {p["id"] for p in removed}
    if args.csv.is_file():
        with args.csv.open(newline="", encoding="utf-8") as source:
            rows = list(csv.reader(source))
        id_column = rows[0].index("id")
        kept_rows = [rows[0]] + [row for row in rows[1:] if row[id_column] not in removed_ids]
        with args.csv.open("w", newline="", encoding="utf-8") as target:
            csv.writer(target, lineterminator="\n").writerows(kept_rows)
        print(f"{len(rows) - len(kept_rows)} rows removed from {args.csv}", file=sys.stderr)

    id_list = ",\n    ".join(f"'{band_id}'" for band_id in sorted(removed_ids))
    print(
        "-- Remove non-artist entries; starred ones stay (favourites use ON DELETE RESTRICT).\n"
        "DELETE FROM public.bands AS b\n"
        f"WHERE b.id IN (\n    {id_list}\n)\n"
        "AND NOT EXISTS (SELECT 1 FROM public.favourites AS f WHERE f.band_id = b.id);"
    )


if __name__ == "__main__":
    main()
