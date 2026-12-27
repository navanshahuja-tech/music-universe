"""Tests for genre_families.py."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from genre_families import is_pop_style, tag_family  # noqa: E402


def test_pop_styles_are_pop():
    for genre in ("Pop", "Synth-Pop", "synthpop", "J-Pop", "electropop", "indie pop", "teen pop"):
        assert is_pop_style(genre), genre


def test_styles_of_other_genres_are_not():
    for genre in ("pop rock", "power pop", "latin pop", "folk pop", "pop punk", "dream pop", "techno", "!!!"):
        assert not is_pop_style(genre), genre


def test_tag_family_keeps_its_precedence():
    assert tag_family("pop punk") == "punk"
    assert tag_family("synth pop") == "electronic"
    assert tag_family("dubstep") == "electronic"
