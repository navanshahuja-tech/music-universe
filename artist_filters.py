"""Which MusicBrainz entries stay off the map, shared by the map pipeline and prune_map.py."""

from __future__ import annotations

import re
import unicodedata
from typing import Mapping, Optional


def normalize_tag(value: str) -> str:
    folded = unicodedata.normalize("NFKC", value).casefold()
    return " ".join(re.sub(r"[^\w]+", " ", folded, flags=re.UNICODE).split())


# MusicBrainz special-purpose artists (Various Artists, [unknown], [traditional], ...).
SPECIAL_PURPOSE_ARTIST_IDS = frozenset(
    {
        "89ad4ac3-39f7-470e-963a-56509c546377",  # Various Artists
        "125ec42a-7229-4250-afc5-e057484327fe",  # [unknown]
        "f731ccc4-e22a-43af-a747-64213329e088",  # [anonymous]
        "33cf029c-63b0-41a0-9855-be2a3665fb3b",  # [data]
        "314e1c25-dde7-4e4d-b2f4-0a7b9f7c56dc",  # [dialogue]
        "eec63d3c-3b81-4ad4-b1e4-7c147d4d2b61",  # [no artist]
        "9be7f096-97ec-4615-8957-8d40b5dcbc41",  # [traditional]
        "66ea0139-149f-4a0c-8fbf-5ea9ec4a6e49",  # [Disney]
        "a0ef7e1d-44ff-4039-9435-7d5fefdeecc9",  # [theatre]
        "80a8851f-444c-4539-892b-ad2a49292aa9",  # [church chimes]
        "51118c9d-965d-4f9f-89a1-0091ac5c4f3e",  # [language instruction]
        "49e713ce-c3be-4697-8983-c605fcd4c17b",  # [Christmas music]
        "7e84f845-ac16-41fe-9ff8-df12eb32af55",  # MusicBrainz Test Artist
    }
)
SPECIAL_PURPOSE_NAME = re.compile(r"^\[[^\]]+\]$")
# Entries whose main genre says they are not music: test entries, sleep-noise and
# sound-effect channels, audiobooks and podcasts. Matched against the normalised
# primary genre, so the same check works on map_points.json ("g") via prune_map.py.
NON_ARTIST_GENRES = frozenset(
    {
        "special purpose artist",
        "special purpose",
        "rain sounds",
        "white noise",
        "whitenoise",
        "nature sounds",
        "sound effects",
        "guided meditation",
        "asmr",
        "audio drama",
        "audiobook",
        "has german audiobooks",
        "podcaster",
        "podcast producer",
        "non music",
        # Politicians whose speeches are on MusicBrainz.
        "politician",
        "political commentator",
        "fascist",
        "dictator",
    }
)

# Hate music: white-power / "Rock Against Communism" bands and national socialist
# black metal. MusicBrainz editors also tag many of these bands "twats".
HATE_GENRES = frozenset(
    {
        "rac",
        "racist",
        "rock against communism",
        "white power",
        "white power oi",
        "white power music",
        "nazi",
        "neo nazi",
        "nsbm",
        "national socialist black metal",
        "hatecore",
        "twats",
    }
)
# Many such bands have an ordinary main genre ("oi", "punk rock"), so their tags are
# checked too. Two or more votes in total, so a single troll tag doesn't remove a band.
HATE_TAGS = HATE_GENRES - {"twats"}
HATE_TAG_MIN_VOTES = 2

# Removed by id: recordings of speeches, tagged "speech" like a few real singers.
EXCLUDED_ARTIST_IDS = frozenset(
    {
        "8530d70e-778c-4eba-b08d-831d16783c03",  # Adolf Hitler
    }
)


def is_hate_music(tag_votes: Mapping[str, float]) -> bool:
    """True when hate-music tags (normalised keys) have enough votes in total."""
    return sum(votes for tag, votes in tag_votes.items() if tag in HATE_TAGS) >= HATE_TAG_MIN_VOTES




def is_non_artist(
    artist_id: str,
    name: str,
    primary_genre_name: str,
    tag_votes: Optional[Mapping[str, float]] = None,
) -> bool:
    """True for entries that don't belong on the map.

    MusicBrainz special-purpose entries, non-music genres (sleep noise, audiobooks,
    politicians' speeches) and hate music. ``tag_votes`` (normalised tag -> votes) adds
    the tag check for hate music; without it only the main genre is checked.
    """
    genre = normalize_tag(primary_genre_name)
    return (
        artist_id in SPECIAL_PURPOSE_ARTIST_IDS
        or artist_id in EXCLUDED_ARTIST_IDS
        or SPECIAL_PURPOSE_NAME.fullmatch(name) is not None
        or genre in NON_ARTIST_GENRES
        or genre in HATE_GENRES
        or (tag_votes is not None and is_hate_music(tag_votes))
    )
