"""Tests for pipeline/build_aliases.py (English spellings for search)."""

from build_aliases import needs_spelling, spellings


def test_only_names_in_other_scripts_need_a_spelling():
    assert needs_spelling("Пётр Ильич Чайковский")
    assert needs_spelling("櫻坂46")
    assert not needs_spelling("Sigur Rós")
    assert not needs_spelling("!!!")


def test_the_english_name_comes_first_and_both_orders_are_kept():
    artist = {
        "type": "Person",
        "sort-name": "Utada, Hikaru",
        "aliases": [
            {"name": "宇多田ヒカル", "locale": "ja", "primary": True},
            {"name": "Hikaru Utada", "locale": "en", "primary": True},
            {"name": "Hikki", "locale": None},
            {"name": "Utada Hikaru Cubic U", "type": "Legal name"},
        ],
    }
    assert spellings(artist) == ["Hikaru Utada", "Utada Hikaru", "Hikki"]


def test_sort_name_is_enough():
    tchaikovsky = {"type": "Person", "sort-name": "Tchaikovsky, Pyotr Ilyich", "aliases": []}
    assert spellings(tchaikovsky)[0] == "Pyotr Ilyich Tchaikovsky"
    assert spellings({"type": "Group", "sort-name": "Kino"}) == ["Kino"]
    assert spellings({"type": "Group", "sort-name": "Кино"}) == []
