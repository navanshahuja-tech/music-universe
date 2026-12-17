"""Write web/public/world_base.json, the world globe's land and country borders, from
Natural Earth 1:50m (public domain, naturalearthdata.com), as downloaded from
github.com/nvkelso/natural-earth-vector (geojson/ne_50m_land.geojson and
geojson/ne_50m_admin_0_boundary_lines_land.geojson and
geojson/ne_50m_admin_0_countries.geojson).

    python tools/build_world_base.py LAND.geojson BORDERS.geojson COUNTRIES.geojson

Compact format: {"land": [polygon, ...], "borders": [line, ...], "countries": [label, ...]},
where a polygon is a list of rings and each ring or line is a flat [lon, lat, lon, lat,
...] list, rounded to 0.01° (about 1 km). A country label is [name, lon, lat, height_km]:
Natural Earth's label point, and a letter height that makes the name span about
three-quarters of the country's size, as if painted on the globe.
"""

from __future__ import annotations

import json
import math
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


EARTH_RADIUS_KM = 6371.0
# A letter's advance, in letter heights (wide-spaced capitals).
LETTER_WIDTH = 0.78
MIN_HEIGHT_KM, MAX_HEIGHT_KM = 18.0, 420.0


def ring_area_km2(ring: list[list[float]]) -> float:
    """Spherical-excess-free area of a small lon/lat ring (equal-area sinusoidal sum)."""
    total = 0.0
    for (lon1, lat1, *_), (lon2, lat2, *_) in zip(ring, ring[1:] + ring[:1]):
        total += math.radians(lon2 - lon1) * (2 + math.sin(math.radians(lat1)) + math.sin(math.radians(lat2)))
    return abs(total) * EARTH_RADIUS_KM**2 / 2


def largest_part_km2(geometry: dict) -> float:
    """Area of the country's largest polygon (its mainland), where the name is written."""
    kind, coords = geometry["type"], geometry["coordinates"]
    parts = [coords] if kind == "Polygon" else coords if kind == "MultiPolygon" else []
    return max((ring_area_km2(part[0]) - sum(ring_area_km2(hole) for hole in part[1:]) for part in parts), default=0.0)


def country_label(feature: dict) -> list | None:
    props = feature["properties"]
    name = props.get("NAME")
    lon, lat = props.get("LABEL_X"), props.get("LABEL_Y")
    if not name or lon is None or lat is None:
        return None
    span_km = 0.75 * math.sqrt(largest_part_km2(feature["geometry"]))
    height = min(MAX_HEIGHT_KM, max(MIN_HEIGHT_KM, span_km / (LETTER_WIDTH * len(name))))
    return [name, round(lon, 2), round(lat, 2), round(height)]


def main() -> None:
    land_path, borders_path, countries_path = map(Path, sys.argv[1:4])
    land = [p for f in json.loads(land_path.read_text())["features"] for p in polygons(f["geometry"]) if p]
    borders = [l for f in json.loads(borders_path.read_text())["features"] for l in lines(f["geometry"])]
    countries = [c for f in json.loads(countries_path.read_text())["features"] if (c := country_label(f))]
    countries.sort(key=lambda c: -c[3])
    OUTPUT.write_text(
        json.dumps({"land": land, "borders": borders, "countries": countries}, separators=(",", ":"), ensure_ascii=False)
    )
    print(
        f"{len(land)} land polygons, {len(borders)} border lines, {len(countries)} countries, "
        f"{OUTPUT.stat().st_size / 1e6:.2f} MB"
    )


if __name__ == "__main__":
    main()
