"""Write web/public/map_points_world.json: each artist's spot on the world globe.

Artists with a city (public.bands.city) are placed in a cloud around that city;
artists without one get no spot (null) and are not drawn on the world globe.

Cities' coordinates come from Wikidata (P625): through the MusicBrainz area id
(P982) for cities with one, and for Wikidata cities without one, from the artist's
own formation place / birthplace as wikidata_cities.py picks it.

Inside a city's cloud, similar artists sit together: each artist's spot on the music
universe globe (map_points_sphere.json) is projected onto a disc around the city
(Lambert azimuthal equal-area, centred on the city's artists' mean direction, so
neighbours stay neighbours), then spread evenly by rank so the cloud is uniformly
filled. Bigger cities get bigger clouds.

    SUPABASE_DB_URL=... python pipeline/build_world_positions.py
    python pipeline/build_world_positions.py --carry-over   # monthly sync, see main()
"""

from __future__ import annotations

import argparse
import json
import logging
import math
import re
import subprocess
import sys
import time
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "pipeline"))

logger = logging.getLogger("build_world_positions")

PUBLIC = ROOT / "web" / "public"
EARTH_RADIUS_KM = 6371.0
# Cloud radius in km for a city with n artists: CLOUD_BASE_KM + CLOUD_KM_PER_SQRT * sqrt(n)
# (London, ~2,800 artists: about 70 km).
CLOUD_BASE_KM = 2.0
CLOUD_KM_PER_SQRT = 1.3
POINT = re.compile(r"Point\(\s*(-?[0-9.eE+-]+)\s+(-?[0-9.eE+-]+)\s*\)")

MBID_QUERY = """
SELECT ?mb ?coord ?iso WHERE {
  VALUES ?mb { %s }
  ?place wdt:P982 ?mb ; wdt:P625 ?coord .
  OPTIONAL { ?place wdt:P17/wdt:P297 ?iso . }
}
"""
ARTIST_QUERY = """
SELECT ?artist ?prop ?place ?placeLabel ?mbArea ?coord ?iso WHERE {
  VALUES ?artist { %s }
  VALUES (?prop ?claim) { ("P740" wdt:P740) ("P19" wdt:P19) }
  ?artist ?claim ?place .
  ?place wdt:P31/wdt:P279* wd:Q486972 ; wdt:P625 ?coord .
  OPTIONAL { ?place wdt:P982 ?mbArea . }
  OPTIONAL { ?place wdt:P17/wdt:P297 ?iso . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
}
"""


# Former countries (MusicBrainz codes) and the countries their cities are in today.
FORMER_COUNTRIES = {
    "SU": {"RU", "UA", "BY", "KZ", "GE", "AM", "AZ", "LT", "LV", "EE", "MD", "UZ", "TM", "TJ", "KG"},
    "YU": {"RS", "HR", "SI", "BA", "MK", "ME", "XK"},
    "CS": {"RS", "ME", "XK"},
    "XC": {"CZ", "SK"},
    "XG": {"DE"},
    "DD": {"DE"},
}
# Territories and the country they belong to: an artist from either may be in a city of either.
SOVEREIGN = {
    **{code: "US" for code in ("PR", "GU", "VI", "AS", "MP", "UM")},
    **{code: "CN" for code in ("HK", "MO")},
    **{code: "DK" for code in ("GL", "FO")},
    **{code: "NL" for code in ("AW", "CW", "SX", "BQ")},
    **{code: "FR" for code in ("GP", "MQ", "GF", "RE", "YT", "PF", "NC", "PM", "BL", "MF", "WF")},
    **{code: "GB" for code in ("GI", "BM", "KY", "VG", "AI", "MS", "TC", "FK", "IM", "JE", "GG", "SH")},
    **{code: "NO" for code in ("SJ",)},
    **{code: "AU" for code in ("CX", "CC", "NF")},
}


def country_family(code: str) -> set[str]:
    """A country code, the country it belongs to, and today's countries of a former one."""
    code = code.upper()
    family = {code, SOVEREIGN.get(code, code)}
    family |= FORMER_COUNTRIES.get(code, set())
    return family


def city_in_country(artist_country: str | None, city_countries: set[str]) -> bool:
    """Whether an artist's city lies in their country (unknown either way counts as yes).

    Catches cities that are a birthplace abroad, e.g. Cliff Richard (GB) born in Lucknow.
    """
    if not artist_country or artist_country.upper() in {"XE", "XW", "XX"} or not city_countries:
        return True
    artist = country_family(artist_country)
    return any(artist & country_family(code) for code in city_countries)


# Where a former country's artists go when placed by country.
FORMER_COUNTRY_SPOT = {"SU": "RU", "YU": "RS", "CS": "RS", "XC": "CZ", "XG": "DE", "DD": "DE"}
# Natural Earth 1:50m label points by ISO code: [lon, lat, name, span_km] (made from
# ne_50m_admin_0_countries.geojson, the same points the world globe writes names at;
# span_km as in tools/build_world_base.py).
COUNTRY_POINTS = Path(__file__).resolve().parent / "country_points.json"
KM_PER_DEGREE = math.pi * EARTH_RADIUS_KM / 180


def country_spot(
    code: str | None, points: Mapping[str, list], count: int = 1
) -> tuple[str, tuple[float, float], str] | None:
    """The cloud `count` artists placed by country join: (key, lon/lat, country name).

    The cloud sits south of the country's label point, where its name is written, so
    the name stays readable: its top edge is a fifth of the country's size (and of
    its own radius) below the name, which keeps a small country's cloud inside it.
    """
    if not code:
        return None
    code = FORMER_COUNTRY_SPOT.get(code.upper(), code.upper())
    point = points.get(code)
    if not point:
        return None
    lon, lat, name, span_km = float(point[0]), float(point[1]), str(point[2]), float(point[3])
    offset_km = 1.2 * cloud_radius_km(count) + 0.2 * span_km
    return f"country:{code}", (lon, max(-89.0, lat - offset_km / KM_PER_DEGREE)), name


def parse_point(literal: str) -> tuple[float, float] | None:
    """(lon, lat) from a WKT literal such as 'Point(-0.1275 51.507222222)'."""
    match = POINT.search(literal or "")
    if not match:
        return None
    lon, lat = float(match.group(1)), float(match.group(2))
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        return None
    return lon, lat


def unit_vectors(lon_lat: np.ndarray) -> np.ndarray:
    lon, lat = np.radians(lon_lat[:, 0]), np.radians(lon_lat[:, 1])
    return np.stack([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)], axis=1)


def cloud_offsets(universe_lon_lat: np.ndarray) -> np.ndarray:
    """2-D offsets in a unit disc for one city's artists, from their music-universe
    positions: similar artists (near each other on the universe globe) end up near each
    other in the disc, and the disc is evenly filled."""
    n = len(universe_lon_lat)
    if n == 1:
        return np.zeros((1, 2))
    vectors = unit_vectors(universe_lon_lat)
    centre = vectors.mean(axis=0)
    if np.linalg.norm(centre) < 1e-9:
        centre = vectors[0]
    centre = centre / np.linalg.norm(centre)
    # Tangent basis at the centre.
    helper = np.array([0.0, 0.0, 1.0]) if abs(centre[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
    east = np.cross(helper, centre)
    east /= np.linalg.norm(east)
    north = np.cross(centre, east)
    # Lambert azimuthal equal-area projection: radius 2*sin(angle/2), in [0, 2].
    cos_angle = np.clip(vectors @ centre, -1.0, 1.0)
    radius = np.sqrt(np.maximum(2.0 - 2.0 * cos_angle, 0.0))
    direction = np.stack([vectors @ east, vectors @ north], axis=1)
    length = np.linalg.norm(direction, axis=1)
    length[length < 1e-12] = 1.0
    direction /= length[:, None]
    # Spread evenly: the k-th nearest to the centre goes to radius sqrt((k + 0.5) / n).
    order = np.argsort(radius, kind="stable")
    even = np.empty(n)
    even[order] = np.sqrt((np.arange(n) + 0.5) / n)
    return direction * even[:, None]


def cloud_radius_km(n: int) -> float:
    return CLOUD_BASE_KM + CLOUD_KM_PER_SQRT * math.sqrt(n)


def offset_lon_lat(lon: float, lat: float, offsets_km: np.ndarray) -> np.ndarray:
    """Move from (lon, lat) by east/north offsets in km (small-distance approximation,
    good to well under 1% at cloud sizes)."""
    lat_rad = math.radians(lat)
    d_lat = np.degrees(offsets_km[:, 1] / EARTH_RADIUS_KM)
    d_lon = np.degrees(offsets_km[:, 0] / (EARTH_RADIUS_KM * max(math.cos(lat_rad), 0.05)))
    out = np.stack([lon + d_lon, np.clip(lat + d_lat, -89.9, 89.9)], axis=1)
    out[:, 0] = (out[:, 0] + 180.0) % 360.0 - 180.0
    return out


def layout(
    ids: Sequence[str],
    universe: np.ndarray,
    city_of: Mapping[str, str],
    coord_of_city: Mapping[str, tuple[float, float]],
) -> tuple[np.ndarray, dict[str, int]]:
    """World [lon, lat] per artist (NaN where none), in ``ids`` order."""
    groups: dict[str, list[int]] = defaultdict(list)
    for index, artist_id in enumerate(ids):
        key = city_of.get(artist_id)
        if key is not None and key in coord_of_city:
            groups[key].append(index)
    world = np.full((len(ids), 2), np.nan)
    for key, members in groups.items():
        lon, lat = coord_of_city[key]
        offsets = cloud_offsets(universe[members]) * cloud_radius_km(len(members))
        world[members] = offset_lon_lat(lon, lat, offsets)
    sizes = {key: len(members) for key, members in groups.items()}
    return world, sizes


def sparql(session: Any, query: str, attempts: int = 5) -> list[dict[str, Any]]:
    from wikidata_cities import ENDPOINT, USER_AGENT

    for attempt in range(attempts):
        try:
            response = session.post(
                ENDPOINT,
                data={"query": query},
                headers={"Accept": "application/sparql-results+json", "User-Agent": USER_AGENT},
                timeout=90,
            )
        except Exception as error:
            logger.warning("Query failed (%s); retrying", error)
            time.sleep(5 * (attempt + 1))
            continue
        if response.status_code == 429:
            time.sleep(int(response.headers.get("Retry-After", "30") or 30))
            continue
        if response.status_code >= 500:
            time.sleep(5 * (attempt + 1))
            continue
        response.raise_for_status()
        return response.json().get("results", {}).get("bindings", [])
    raise RuntimeError("Wikidata query failed")


def _value(binding: Mapping[str, Any], key: str) -> str:
    cell = binding.get(key)
    return cell.get("value", "") if isinstance(cell, Mapping) else ""


def chunks(items: Sequence[str], size: int) -> Iterable[Sequence[str]]:
    for start in range(0, len(items), size):
        yield items[start : start + size]


def mbid_coordinates(
    session: Any, mbids: Sequence[str]
) -> tuple[dict[str, tuple[float, float]], dict[str, set[str]]]:
    """MusicBrainz area id -> coordinates, and -> the ISO codes of its country (P17)."""
    coords: dict[str, tuple[float, float]] = {}
    countries: dict[str, set[str]] = {}
    for batch in chunks(sorted(mbids), 300):
        values = " ".join(f'"{mbid}"' for mbid in batch)
        for binding in sparql(session, MBID_QUERY % values):
            point = parse_point(_value(binding, "coord"))
            mbid = _value(binding, "mb")
            if point and mbid and mbid not in coords:
                coords[mbid] = point
            if mbid and _value(binding, "iso"):
                countries.setdefault(mbid, set()).add(_value(binding, "iso").upper())
        time.sleep(0.5)
    return coords, countries


def artist_place_coordinates(
    session: Any, qids: Sequence[str]
) -> tuple[dict[str, tuple[float, float]], dict[str, set[str]]]:
    """Artist QID -> coordinates of the place wikidata_cities.py picks for it, and -> the
    ISO codes of that place's country."""
    from wikidata_cities import pick_places

    coords: dict[str, tuple[float, float]] = {}
    countries: dict[str, set[str]] = {}
    for batch in chunks(sorted(qids), 100):
        bindings = sparql(session, ARTIST_QUERY % " ".join(f"wd:{qid}" for qid in batch))
        place_coord: dict[str, tuple[float, float]] = {}
        place_iso: dict[str, set[str]] = {}
        for binding in bindings:
            place = _value(binding, "place").rsplit("/", 1)[-1]
            point = parse_point(_value(binding, "coord"))
            if point:
                place_coord.setdefault(place, point)
            if _value(binding, "iso"):
                place_iso.setdefault(place, set()).add(_value(binding, "iso").upper())
        for artist, place in pick_places(bindings).items():
            if place.qid in place_coord:
                coords[artist] = place_coord[place.qid]
                countries[artist] = place_iso.get(place.qid, set())
        time.sleep(0.5)
    return coords, countries


def write_world(path: Path, ids: Sequence[str], world: np.ndarray) -> None:
    flat: list[float | None] = []
    for lon, lat in world:
        if math.isnan(lon):
            flat.extend((None, None))
        else:
            flat.extend((round(float(lon), 4), round(float(lat), 4)))
    payload = {
        "version": 1,
        "count": len(ids),
        "first": ids[0],
        "last": ids[-1],
        "lonLat": flat,
    }
    path.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")


def carry_over(old_ids: Sequence[str], old_flat: Sequence[float | None], ids: Sequence[str]) -> np.ndarray:
    """The spots of ``old_ids`` (flat lon, lat, …) in the order of ``ids``; new artists get none."""
    if len(old_flat) != 2 * len(old_ids):
        raise SystemExit("The committed map_points_world.json does not match its map_points.json")
    spot = {artist_id: index for index, artist_id in enumerate(old_ids)}
    world = np.full((len(ids), 2), np.nan)
    for index, artist_id in enumerate(ids):
        old = spot.get(artist_id)
        if old is not None and old_flat[2 * old] is not None:
            world[index] = (old_flat[2 * old], old_flat[2 * old + 1])
    return world


def committed(name: str) -> Any:
    """A file of web/public as last committed (before the sync rewrote it)."""
    return json.loads(subprocess.check_output(["git", "show", f"HEAD:web/public/{name}"], cwd=ROOT))


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--output", type=Path, default=PUBLIC / "map_points_world.json")
    parser.add_argument(
        "--carry-over",
        action="store_true",
        help="no database or network: put the committed spots in the new map's order (monthly sync)",
    )
    return parser.parse_args()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    args = parse_args()
    if args.carry_over:
        old_ids = [point["id"] for point in committed("map_points.json")]
        new_ids = [point["id"] for point in json.loads((PUBLIC / "map_points.json").read_text(encoding="utf-8"))]
        world = carry_over(old_ids, committed("map_points_world.json")["lonLat"], new_ids)
        write_world(args.output, new_ids, world)
        logger.info("Carried over %s spots", f"{int(np.sum(~np.isnan(world[:, 0]))):,}")
        return
    import psycopg2
    import requests

    from sync_artists import database_url, write_summary

    points = json.loads((PUBLIC / "map_points.json").read_text(encoding="utf-8"))
    sphere = json.loads((PUBLIC / "map_points_sphere.json").read_text(encoding="utf-8"))
    ids = [point["id"] for point in points]
    if sphere["count"] != len(ids) or sphere["first"] != ids[0] or sphere["last"] != ids[-1]:
        raise SystemExit("map_points_sphere.json does not match map_points.json")
    universe = np.asarray(sphere["lonLat"], dtype=float).reshape(-1, 2)

    connection = psycopg2.connect(database_url())
    try:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT id, city, city_mbid, city_source, wikidata_id, country FROM public.bands WHERE city IS NOT NULL"
            )
            rows = cursor.fetchall()
    finally:
        connection.close()
    by_id = {point["id"]: point for point in points}
    on_map = set(ids)
    rows = [row for row in rows if row[0] in on_map]
    logger.info("%s artists on the map have a city", f"{len(rows):,}")

    session = requests.Session()
    mbids = sorted({row[2] for row in rows if row[2]})
    by_mbid, mbid_countries = mbid_coordinates(session, mbids)
    logger.info("Coordinates for %s of %s MusicBrainz cities", f"{len(by_mbid):,}", f"{len(mbids):,}")
    loose = sorted({row[4] for row in rows if not row[2] and row[3] == "wikidata" and row[4]})
    by_artist, artist_countries = artist_place_coordinates(session, loose)
    logger.info("Coordinates for %s of %s Wikidata cities without a MusicBrainz id", f"{len(by_artist):,}", f"{len(loose):,}")

    city_of: dict[str, str] = {}
    coord_of_city: dict[str, tuple[float, float]] = {}
    names: dict[str, str] = {}
    abroad: list[tuple[str, str, str]] = []
    # Artists whose city is outside their country, by country, placed after the loop
    # once each country cloud's size is known.
    by_country_of: dict[str, list[str]] = defaultdict(list)
    for artist_id, city, mbid, _source, qid, country in rows:
        if mbid and mbid in by_mbid:
            key = f"mb:{mbid}"
            city_countries = mbid_countries.get(mbid, set())
            coord = by_mbid[mbid]
        elif not mbid and qid in by_artist:
            lon, lat = by_artist[qid]
            key = f"wd:{city}:{lon:.2f}:{lat:.2f}"
            city_countries = artist_countries.get(qid, set())
            coord = (lon, lat)
        else:
            continue
        # A city outside the artist's country is usually a birthplace abroad: place
        # the artist by country instead (below the country's name), not in the wrong
        # country.
        if not city_in_country(country, city_countries):
            abroad.append((artist_id, city, f"{country} vs {'/'.join(sorted(city_countries))}"))
            by_country_of[country.upper()].append(artist_id)
            continue
        coord_of_city[key] = coord
        city_of[artist_id] = key
        names[key] = city
    country_points = json.loads(COUNTRY_POINTS.read_text(encoding="utf-8"))
    by_country = 0
    for country, artist_ids in by_country_of.items():
        spot = country_spot(country, country_points, len(artist_ids))
        if not spot:
            continue
        key, coord, name = spot
        # Two former countries can share a spot (SU and RU): the last size wins, nearly alike.
        coord_of_city[key] = coord
        names[key] = name
        for artist_id in artist_ids:
            city_of[artist_id] = key
        by_country += len(artist_ids)

    world, sizes = layout(ids, universe, city_of, coord_of_city)
    write_world(args.output, ids, world)
    placed = int(np.sum(~np.isnan(world[:, 0])))
    top = sorted(sizes.items(), key=lambda item: -item[1])[:12]
    lines = [
        "| | Artists |",
        "|---|---|",
        f"| On the map | {len(ids):,} |",
        f"| With a city | {len(rows):,} |",
        f"| Placed on the world globe | {placed:,} ({placed / len(ids):.1%}) |",
        f"| City outside the artist's country: placed at their country instead | {by_country:,} |",
        f"| City outside the artist's country, country unknown (not placed) | {len(abroad) - by_country:,} |",
        f"| City without coordinates (not placed) | {len(rows) - placed - (len(abroad) - by_country):,} |",
        "",
        f"{len(sizes):,} cities. Largest: "
        + ", ".join(f"{names[key]} ({n}, {cloud_radius_km(n):.0f} km)" for key, n in top),
        f"Wrote {args.output.relative_to(ROOT)} ({args.output.stat().st_size / 1e6:.1f} MB).",
        "",
        "Best known of them: "
        + ", ".join(
            f"{point['name']} ({city}, {pair})"
            for point, city, pair in sorted(
                ((by_id[artist_id], city, pair) for artist_id, city, pair in abroad),
                key=lambda item: -float(item[0].get("p") or 0),
            )[:25]
        ),
        "",
        "Most common country mismatches: "
        + ", ".join(f"{pair} ({n})" for pair, n in Counter(pair for _, _, pair in abroad).most_common(15)),
    ]
    write_summary("World globe positions", "\n".join(lines))


if __name__ == "__main__":
    main()
