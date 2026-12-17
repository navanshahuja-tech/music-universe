"""Write web/public/world_base.json, the world globe's land and country borders, from
Natural Earth 1:50m (public domain, naturalearthdata.com), as downloaded from
github.com/nvkelso/natural-earth-vector (geojson/ne_50m_land.geojson and
geojson/ne_50m_admin_0_boundary_lines_land.geojson).

    python tools/build_world_base.py LAND.geojson BORDERS.geojson

Compact format: {"land": [polygon, ...], "borders": [line, ...]}, where a polygon is a
list of rings and each ring or line is a flat [lon, lat, lon, lat, ...] list, rounded
to 0.01° (about 1 km).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

OUTPUT = Path(__file__).resolve().parent.parent / "web" / "public" / "world_base.json"


def flat(coordinates: list[list[float]]) -> list[float]:
    out: list[float] = []
    previous = None
    for lon, lat, *_ in coordinates:
        point = (round(lon, 2), round(lat, 2))
        if point != previous:
            out.extend(point)
            previous = point
    return out


def polygons(geometry: dict) -> list[list[list[float]]]:
    kind, coords = geometry["type"], geometry["coordinates"]
    parts = [coords] if kind == "Polygon" else coords if kind == "MultiPolygon" else []
    return [[ring for ring in (flat(r) for r in part) if len(ring) >= 8] for part in parts]


def lines(geometry: dict) -> list[list[float]]:
    kind, coords = geometry["type"], geometry["coordinates"]
    parts = [coords] if kind == "LineString" else coords if kind == "MultiLineString" else []
    return [line for line in (flat(part) for part in parts) if len(line) >= 4]


def main() -> None:
    land_path, borders_path = map(Path, sys.argv[1:3])
    land = [p for f in json.loads(land_path.read_text())["features"] for p in polygons(f["geometry"]) if p]
    borders = [l for f in json.loads(borders_path.read_text())["features"] for l in lines(f["geometry"])]
    OUTPUT.write_text(json.dumps({"land": land, "borders": borders}, separators=(",", ":")))
    print(f"{len(land)} land polygons, {len(borders)} border lines, {OUTPUT.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
