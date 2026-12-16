"""An artist's city from MusicBrainz, shared by the map pipeline and the monthly sync.

MusicBrainz gives each artist up to three areas: ``begin-area`` (where a person was
born or a group was formed), ``area`` (where they are based, often just a country)
and ``end-area``. An area can be anything from a country down to a district, so only
city-level areas count as a city. MusicBrainz areas carry no coordinates; the area's
MusicBrainz id (MBID) is kept so they can be looked up later.
"""

from __future__ import annotations

from typing import Any, Mapping, NamedTuple, Optional

# MusicBrainz area types at city level. "District" is part of a city (Brooklyn,
# Camden); "Municipality" is a city-sized local authority in many countries. Countries,
# subdivisions (states), counties and islands are too coarse to be a city.
CITY_AREA_TYPES = frozenset({"City", "Municipality", "District"})


class City(NamedTuple):
    name: str
    mbid: str


NO_CITY = City("", "")


def _city_area(area: Any) -> Optional[City]:
    if not isinstance(area, Mapping):
        return None
    name = area.get("name")
    mbid = area.get("id")
    if area.get("type") not in CITY_AREA_TYPES or not isinstance(name, str) or not name.strip():
        return None
    return City(name.strip(), mbid.strip() if isinstance(mbid, str) else "")


def extract_city(artist: Mapping[str, Any]) -> City:
    """The artist's home city: the begin area (birthplace or where the group formed)
    when that is a city, else the area they are based in when that is a city, else
    none."""
    for key in ("begin-area", "begin_area", "area"):
        city = _city_area(artist.get(key))
        if city is not None:
            return city
    return NO_CITY


def compact_area(area: Any) -> Any:
    """The parts of an area the pipeline reads (for the candidate cache)."""
    if not isinstance(area, Mapping):
        return area
    return {
        key: area[key]
        for key in ("id", "name", "type", "iso-3166-1-codes")
        if key in area
    }
