"""An artist's city from MusicBrainz, shared by the map pipeline and the monthly sync.

MusicBrainz gives each artist up to three areas: ``begin-area`` (where a person was
born or a group was formed), ``area`` (where they are based, often just a country)
and ``end-area``. An area can be anything from a country down to a district, so only
city-level areas count as a city. MusicBrainz areas carry no coordinates; the area's
MusicBrainz id (MBID) is kept so they can be looked up later.

In the artist dump an artist's areas carry their id and name but no type (it is
null), so the types come from the area dump (``area.tar.xz``, published next to
``artist.tar.xz``): ``read_area_types`` builds an id -> type table from it.
"""

from __future__ import annotations

import json
import tarfile
from pathlib import Path
from typing import Any, Iterable, Mapping, NamedTuple, Optional

# MusicBrainz area types at city level. "District" is part of a city (Brooklyn,
# Camden); "Municipality" is a city-sized local authority in many countries. Countries,
# subdivisions (states), counties and islands are too coarse to be a city.
CITY_AREA_TYPES = frozenset({"City", "Municipality", "District"})


class City(NamedTuple):
    name: str
    mbid: str


NO_CITY = City("", "")
NO_TYPES: Mapping[str, str] = {}


def _city_area(area: Any, types: Mapping[str, str]) -> Optional[City]:
    if not isinstance(area, Mapping):
        return None
    name = area.get("name")
    mbid = area.get("id") if isinstance(area.get("id"), str) else ""
    area_type = area.get("type") or types.get(mbid)
    if area_type not in CITY_AREA_TYPES or not isinstance(name, str) or not name.strip():
        return None
    return City(name.strip(), mbid.strip())


def extract_city(artist: Mapping[str, Any], types: Mapping[str, str] = NO_TYPES) -> City:
    """The artist's home city: the begin area (birthplace or where the group formed)
    when that is a city, else the area they are based in when that is a city, else
    none. ``types`` maps area MBIDs to their type, for areas that carry none (as in
    the artist dump)."""
    for key in ("begin-area", "begin_area", "area"):
        city = _city_area(artist.get(key), types)
        if city is not None:
            return city
    return NO_CITY


def area_types_from_lines(lines: Iterable[bytes | str], field: str = "type") -> dict[str, str]:
    """MBID -> ``field`` ("type" or "name") for every area in JSON-lines area records
    that has one."""
    values: dict[str, str] = {}
    for line in lines:
        try:
            area = json.loads(line)
        except ValueError:
            continue
        if not isinstance(area, dict) or not isinstance(area.get("id"), str):
            continue
        value = area.get(field)
        if isinstance(value, str) and value.strip():
            values[area["id"]] = value.strip()
    return values


def read_area_types(dump_path: Path, field: str = "type") -> dict[str, str]:
    """MBID -> type (or another field, such as "name") for every area in a
    MusicBrainz JSON area dump (area.tar.xz)."""
    with tarfile.open(dump_path, mode="r|xz") as archive:
        for member in archive:
            if member.name.lstrip("./") == "mbdump/area" and member.isfile():
                stream = archive.extractfile(member)
                if stream is not None:
                    with stream:
                        return area_types_from_lines(stream, field)
    raise FileNotFoundError(f"Archive member 'mbdump/area' was not found in {dump_path}")


def read_area_names(dump_path: Path) -> dict[str, str]:
    """MBID -> MusicBrainz name for every area in an area dump (area.tar.xz)."""
    return read_area_types(dump_path, "name")


def compact_area(area: Any) -> Any:
    """The parts of an area the pipeline reads (for the candidate cache)."""
    if not isinstance(area, Mapping):
        return area
    return {
        key: area[key]
        for key in ("id", "name", "type", "iso-3166-1-codes")
        if key in area
    }
