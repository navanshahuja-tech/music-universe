"""Tests for pipeline/build_world_positions.py (artists' spots on the world globe)."""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from build_world_positions import (  # noqa: E402
    COUNTRY_POINTS,
    carry_over,
    city_in_country,
    cloud_offsets,
    cloud_radius_km,
    country_spot,
    layout,
    parse_point,
)


def test_carry_over_follows_the_new_order():
    world = carry_over(["a", "b", "c"], [1.0, 2.0, None, None, 5.0, 6.0], ["c", "new", "b", "a"])
    assert world[0].tolist() == [5.0, 6.0]
    assert world[3].tolist() == [1.0, 2.0]
    assert np.isnan(world[1:3]).all()


def test_parse_point():
    assert parse_point("Point(-0.1275 51.507222222)") == (-0.1275, 51.507222222)
    assert parse_point("Point(200 10)") is None
    assert parse_point("") is None


def test_cloud_fills_a_unit_disc_and_keeps_neighbours_together():
    rng = np.random.default_rng(1)
    # Two genre groups far apart on the universe globe, 50 artists each.
    group_a = np.column_stack([rng.normal(-100, 3, 50), rng.normal(20, 3, 50)])
    group_b = np.column_stack([rng.normal(60, 3, 50), rng.normal(-30, 3, 50)])
    offsets = cloud_offsets(np.vstack([group_a, group_b]))
    radius = np.linalg.norm(offsets, axis=1)
    assert radius.max() <= 1.0 + 1e-9
    assert np.isclose(np.sort(radius)[-1], math.sqrt(99.5 / 100))
    # Each group stays on its own side: the groups' centres are far apart.
    gap = np.linalg.norm(offsets[:50].mean(axis=0) - offsets[50:].mean(axis=0))
    assert gap > 0.6


def test_single_artist_sits_on_the_city():
    assert np.allclose(cloud_offsets(np.array([[10.0, 20.0]])), 0)


def test_layout_places_only_artists_with_a_known_city():
    ids = ["a", "b", "c"]
    universe = np.array([[0.0, 0.0], [1.0, 1.0], [2.0, 2.0]])
    world, sizes = layout(ids, universe, {"a": "mb:x", "b": "mb:x", "c": "mb:unknown"}, {"mb:x": (-0.13, 51.5)})
    assert sizes == {"mb:x": 2}
    assert np.isnan(world[2]).all()
    for lon, lat in world[:2]:
        km = math.hypot((lon + 0.13) * 111.2 * math.cos(math.radians(51.5)), (lat - 51.5) * 111.2)
        assert km <= cloud_radius_km(2) * 1.01


def test_city_in_country():
    # Cliff Richard (GB), born in Lucknow: left off the world globe.
    assert not city_in_country("GB", {"IN"})
    assert city_in_country("GB", {"GB"})
    # Former countries: a Soviet band from Kyiv, a Yugoslav one from Zagreb.
    assert city_in_country("SU", {"UA"})
    assert city_in_country("YU", {"HR"})
    assert city_in_country("XG", {"DE"})
    # Territories either way round.
    assert city_in_country("PR", {"US"})
    assert city_in_country("US", {"PR"})
    assert city_in_country("HK", {"CN"})
    # Unknown either way, or a disputed city with two countries.
    assert city_in_country(None, {"IN"})
    assert city_in_country("XW", {"IN"})
    assert city_in_country("GB", set())
    assert city_in_country("PS", {"IL", "PS"})


def test_country_spot():
    points = json.loads(COUNTRY_POINTS.read_text(encoding="utf-8"))
    key, (lon, lat), name = country_spot("GB", points, 300)
    assert key == "country:GB" and name == "United Kingdom"
    # Below the name (label point 54.4° N), still in Great Britain.
    assert lon == points["GB"][0] and 52.5 < lat < 53.8
    # A small country's cloud stays close to its name.
    assert points["LU"][1] - country_spot("LU", points)[1][1] < 0.2
    # A Soviet artist goes to Russia; an unknown code nowhere.
    assert country_spot("SU", points)[0] == "country:RU"
    assert country_spot("ZZ", points) is None
    assert country_spot(None, points) is None
