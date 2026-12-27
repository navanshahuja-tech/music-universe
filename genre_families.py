"""Which broad genre family (Rock, Pop, Metal, ...) a tag belongs to."""

from __future__ import annotations

import functools
from typing import Optional

from artist_filters import normalize_tag

# Broad genre families for coloring and filtering. Each tag maps to the first family
# whose phrase occurs in it as whole tokens, so order encodes precedence
# ("rap metal" -> metal, "pop punk" -> punk, "synth pop" -> electronic,
# "pop rock" -> rock, "trip hop" -> electronic, "dub" -> reggae but not "dubstep").
_FAMILY_PHRASES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("metal", ("metal", "metalcore", "deathcore", "grindcore", "djent", "doom",
               "sludge", "thrash", "nwobhm", "powerviolence")),
    ("punk", ("punk", "hardcore", "emo", "screamo", "oi", "crust", "mathcore",
              "post hardcore", "riot grrrl", "ska punk")),
    ("hiphop", ("hip hop", "hiphop", "rap", "trap", "grime", "drill", "boom bap",
                "phonk", "crunk", "horrorcore", "turntablism")),
    ("reggae", ("reggae", "dub", "ska", "dancehall", "rocksteady", "roots reggae")),
    ("latin", ("latin", "salsa", "reggaeton", "bossa nova", "samba", "cumbia", "tango",
               "bachata", "mpb", "flamenco", "regional mexican", "banda", "corridos",
               "merengue", "forró", "sertanejo", "bolero", "mariachi", "norteño")),
    ("jazz", ("jazz", "bebop", "swing", "big band", "hard bop", "bop", "dixieland")),
    ("blues", ("blues", "delta blues", "boogie woogie")),
    ("classical", ("classical", "baroque", "opera", "orchestral", "symphony",
                   "symphonic", "chamber music", "romantic", "renaissance", "choral",
                   "minimalism", "modern classical", "contemporary classical",
                   "impressionism", "medieval", "art song", "lieder")),
    ("soundtrack", ("soundtrack", "video game music", "vgm", "film score", "score",
                    "anime", "musical", "show tunes", "chiptune")),
    ("electronic", ("electronic", "electronica", "techno", "house", "trance", "edm",
                    "dubstep", "drum and bass", "dnb", "jungle", "idm", "electro",
                    "synth pop", "synthpop", "synthwave", "vaporwave", "breakbeat",
                    "breakcore", "garage", "uk garage", "downtempo", "trip hop",
                    "chillout", "hardstyle", "gabber", "eurodance", "electropop",
                    "future bass", "glitch", "footwork", "big beat", "disco",
                    "nu disco", "chillwave", "witch house", "hyperpop", "dance",
                    "darkwave", "ebm", "industrial", "lofi", "lo fi")),
    ("ambient", ("ambient", "experimental", "noise", "drone", "avant garde",
                 "new age", "field recordings", "musique concrète", "sound art",
                 "dark ambient", "harsh noise", "free improvisation", "lowercase")),
    ("rnb", ("r b", "rnb", "soul", "funk", "neo soul", "motown", "gospel",
             "new jack swing", "quiet storm", "contemporary r b", "doo wop")),
    ("folk", ("folk", "country", "bluegrass", "americana", "singer songwriter",
              "acoustic", "alt country", "outlaw country", "honky tonk", "celtic",
              "sea shanties", "neofolk")),
    ("rock", ("rock", "grunge", "shoegaze", "britpop", "post rock", "new wave",
              "psychedelic", "krautrock", "indie", "alternative", "garage rock",
              "rockabilly", "surf", "jangle pop", "power pop", "post punk revival",
              "math rock", "noise rock", "stoner", "slowcore", "space rock", "deathrock",
              "acoustic rock",
              "goth", "gothic", "visual kei")),
    ("pop", ("pop", "k pop", "j pop", "c pop", "kpop", "jpop", "mandopop", "cantopop",
             "idol", "boy band", "girl group", "schlager", "opm", "city pop",
             "teen pop", "bubblegum", "adult contemporary", "easy listening",
             "chanson", "europop", "enka", "kayōkyoku", "anison", "vocal")),
    ("world", ("world", "afrobeat", "afrobeats", "afropop", "highlife", "bollywood",
               "filmi", "traditional", "arabic", "turkish", "persian", "indian classical",
               "hindustani", "carnatic", "qawwali", "fado", "klezmer", "balkan",
               "gamelan", "mbalax", "soukous", "rai", "kpop traditional", "polka",
               "bhangra", "punjabi", "punjabi pop", "desi", "haryanvi", "bhojpuri",
               "ghazal", "sufi")),
)

# An artist whose main genre is one of these, "pop" itself or another "... pop" of the pop
# family ("j-pop", "teen pop") is Pop, whatever their other tags add up to. Styles named
# after pop but built on another genre stay there: pop rock, power pop, dream pop,
# latin pop, folk pop, pop rap, pop punk.
_POP_STYLES = frozenset({
    "synth pop", "synthpop", "electropop", "electro pop", "dance pop", "hyperpop",
    "indie pop", "bedroom pop", "alternative pop", "art pop", "baroque pop", "chamber pop",
    "europop", "mandopop", "cantopop",
})
# These go by the artist's other tags (dream pop is mostly shoegaze and indie rock).
_NOT_POP_STYLES = frozenset({"dream pop", "swamp pop"})


def _tag_tokens(key: str) -> tuple[str, ...]:
    return tuple(key.split())


def _matches(tokens: tuple[str, ...], phrase: tuple[str, ...]) -> bool:
    """True when ``phrase`` occurs as consecutive whole tokens (so "dub" != "dubstep")."""
    size = len(phrase)
    return any(tokens[index : index + size] == phrase for index in range(len(tokens) - size + 1))


@functools.lru_cache(maxsize=1)
def _family_rules() -> tuple[tuple[str, tuple[tuple[str, ...], ...]], ...]:
    return tuple(
        (family, tuple(_tag_tokens(normalize_tag(phrase)) for phrase in phrases))
        for family, phrases in _FAMILY_PHRASES
    )


@functools.lru_cache(maxsize=1)
def _exact_family_phrases() -> dict[str, str]:
    """Whole-tag lookups: a phrase that *is* the tag beats partial matches."""
    exact: dict[str, str] = {}
    for family, phrases in _family_rules():
        for phrase in phrases:
            exact.setdefault("".join(phrase), family)
    return exact


@functools.lru_cache(maxsize=None)
def tag_family(key: str) -> Optional[str]:
    """Broad genre family for a normalized tag.

    An exact phrase match wins ("acoustic rock" -> rock even though "acoustic" is a
    folk phrase); otherwise the first family, in precedence order, whose phrase
    occurs in the tag as whole tokens.
    """
    tokens = _tag_tokens(key)
    joined = "".join(tokens)
    exact = _exact_family_phrases().get(joined)
    if exact is not None:
        return exact
    for family, phrases in _family_rules():
        for phrase in phrases:
            if _matches(tokens, phrase) or (len(phrase) > 1 and joined == "".join(phrase)):
                return family
    return None


def is_pop_style(genre: str) -> bool:
    """True when an artist with this main genre belongs to Pop (see _POP_STYLES)."""
    key = normalize_tag(genre)
    if key in _NOT_POP_STYLES:
        return False
    return key in _POP_STYLES or (key.split()[-1:] == ["pop"] and tag_family(key) == "pop")
