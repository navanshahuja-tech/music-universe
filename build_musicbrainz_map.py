"""Build compact map data from a streaming MusicBrainz artist dump."""

from __future__ import annotations

import argparse
import csv
import functools
import gzip
import heapq
import logging
import math
import re
import tarfile
import time
from pathlib import Path
from typing import Any, Iterator, Mapping, NamedTuple, Optional

import numpy as np
import orjson
import umap
from scipy.sparse import csr_matrix
from scipy.spatial import cKDTree
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction import DictVectorizer
from sklearn.feature_extraction.text import TfidfTransformer
from sklearn.preprocessing import normalize
from tqdm import tqdm

from artist_area import NO_TYPES, compact_area, extract_city
from artist_filters import is_non_artist, normalize_tag

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)
logger = logging.getLogger(__name__)

NOISY_TAGS = {
    "albums i own",
    "awesome",
    "check",
    "favorite",
    "favorites",
    "fixme",
    "my favorite",
    "seen live",
}
UNDER_LISTENERS = re.compile(r"^under\s+\d+\s+listeners?$")
YEAR_PATTERN = re.compile(r"\d{4}")
SVD_COMPONENTS = 50

# Popularity (see popularity_score). Thresholds come from the full dump: the
# largest organic per-tag vote count is ~70, and among the 3,000 best-tagged
# artists organic ones have at most 5 tags within 75% of their top tag's votes.
TOP_TAGS = 15
TAG_VOTE_CAP = 30.0
RATING_VOTE_CAP = 60.0
BRIGADE_VOTE_CEILING = 80.0
FLAT_TAG_RATIO = 0.75
FLAT_TAG_MIN_VOTES = 5.0
MAX_ORGANIC_FLAT_TAGS = 5
MIN_SPAM_FACTOR = 0.1

# Explore filters: compact artist-type codes written to map_points.json ("t").
# Missing "t" means other/unknown. "c" is the country code, "d": 1 means ended
# (a band that split up, or a solo artist who has died).
ARTIST_TYPE_CODES = {
    "Group": "g",
    "Person": "p",
    "Orchestra": "o",
    "Choir": "o",
    "Character": "v",
}

# Era filter (see career_start).
PERSON_DEBUT_AGE = 20
CURRENT_YEAR = time.gmtime().tm_year

# "Similar artists" lists (see similar_artists).
SIMILAR_ARTISTS = 8
SIMILAR_CANDIDATES = 40
SIMILAR_POPULARITY_WEIGHT = 0.05

# Feature weighting (see build_feature_matrix).
MIN_TAG_ARTISTS = 3
NON_MUSICAL_TAG_WEIGHT = 0.3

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

# UMAP layout, chosen by measuring how many of each artist's 15 most similar
# artists (cosine, SVD space) are also its 15 nearest map neighbours:
#   n_neighbors=30, min_dist=0.45, spread=1.6, separation 3.0  -> 0.33 (uniform grid)
#   n_neighbors=15, min_dist=0.02, spread=1.0, separation 0.2  -> 0.45 (tight clusters)
# A small n_neighbors/min_dist keeps similar artists packed together. The separation
# (in [-1000, 1000] map units) only un-stacks artists with identical tags; larger
# values flatten clusters into an evenly spaced grid.
UMAP_NEIGHBORS = 15
UMAP_MIN_DIST = 0.02
UMAP_SPREAD = 1.0
MIN_POINT_DISTANCE = 0.2
# Sphere layout (--embedding sphere): the 2D map wrapped onto a globe.
# SPHERE_DENSITY_BLEND 0 = plain equal-area wrap (dense front, sparse back),
# 1 = even density front to back; 0.5 keeps 2D quality and uses 58% of the globe.
SPHERE_DENSITY_BLEND = 0.5
SPHERE_MIN_SEPARATION = 6e-4  # radians
CSV_COLUMNS = (
    "id",
    "name",
    "type",
    "country",
    "begin_year",
    "end_year",
    "ended",
    "primary_genre",
    "tags",
    "x",
    "y",
    "popularity",
    "similar_ids",
)


class ArtistRecord(NamedTuple):
    artist_id: str
    name: str
    artist_type: str
    country: str
    begin_year: Optional[int]
    end_year: Optional[int]
    ended: bool
    tag_weights: dict[str, float]
    tag_names: dict[str, str]
    genre_weights: dict[str, float]
    popularity: int
    # Home city from the MusicBrainz begin area or area (artist_area.extract_city);
    # empty when MusicBrainz only knows a country or less.
    city: str = ""
    city_mbid: str = ""


def _compact(value: str) -> str:
    return normalize_tag(value).replace(" ", "")


def is_noisy_tag(name: str, artist_name: str) -> bool:
    normalized = normalize_tag(name)
    if (
        not normalized
        or normalized in NOISY_TAGS
        or UNDER_LISTENERS.fullmatch(normalized) is not None
    ):
        return True
    # Self-referential tags ("carlo zerulo dj", "carlozerulodjremix") describe the
    # artist's name, not their sound.
    compact_tag, compact_artist = _compact(name), _compact(artist_name)
    return compact_tag == compact_artist or (
        len(compact_artist) >= 6 and compact_tag.startswith(compact_artist)
    )


def parse_count(value: Any) -> float:
    try:
        count = float(value)
    except (TypeError, ValueError):
        return 0.0
    if not math.isfinite(count):
        return 0.0
    return max(0.0, count)


def parse_year(value: Any) -> Optional[int]:
    if not isinstance(value, str):
        return None
    match = YEAR_PATTERN.search(value)
    return int(match.group(0)) if match else None


def _records(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    return [entry for entry in value if isinstance(entry, dict)]


def extract_country(artist: dict[str, Any]) -> str:
    country = artist.get("country")
    if isinstance(country, str) and country.strip():
        return country.strip()

    area = artist.get("area")
    if isinstance(area, dict):
        codes = area.get("iso-3166-1-codes")
        if isinstance(codes, list) and codes and isinstance(codes[0], str):
            return codes[0]
    return ""


def popularity_score(
    tag_votes: dict[str, float],
    max_raw_votes: float,
    rating_votes: float,
) -> int:
    """Spam-resistant popularity from MusicBrainz community votes.

    Raw vote sums are easy to brigade: a fan base can push one artist's tags to
    1,000+ votes or apply dozens of self-made tags. The score therefore

    * caps each tag at ``TAG_VOTE_CAP`` votes and counts only the top
      ``TOP_TAGS`` tags, so neither huge counts nor long tag lists dominate;
    * caps rating votes at ``RATING_VOTE_CAP`` (worth half a tag vote each);
    * detects brigading and applies the harsher of two penalties (never below
      ``MIN_SPAM_FACTOR``, so a popular-but-brigaded artist still ranks):
      - a single tag above ``BRIGADE_VOTE_CEILING`` votes (no organic artist has
        one): scaled by ceiling / max votes;
      - flat voting: organic tagging falls off steeply from the top tag, while
        brigades vote every tag nearly equally. More than ``MAX_ORGANIC_FLAT_TAGS``
        tags within ``FLAT_TAG_RATIO`` of the top tag: scaled by (limit / n)^2.

    The result is multiplied by 10 and rounded, so it stays an integer.
    """
    ordered = sorted(tag_votes.values(), reverse=True)
    if not ordered:
        return 0
    score = sum(min(count, TAG_VOTE_CAP) for count in ordered[:TOP_TAGS])
    score += 0.5 * min(rating_votes, RATING_VOTE_CAP)

    factor = 1.0
    if max_raw_votes > BRIGADE_VOTE_CEILING:
        factor = min(factor, BRIGADE_VOTE_CEILING / max_raw_votes)
    flat_floor = max(FLAT_TAG_MIN_VOTES, ordered[0] * FLAT_TAG_RATIO)
    flat_tags = sum(1 for count in ordered if count >= flat_floor)
    if ordered[0] >= FLAT_TAG_MIN_VOTES and flat_tags > MAX_ORGANIC_FLAT_TAGS:
        factor = min(factor, (MAX_ORGANIC_FLAT_TAGS / flat_tags) ** 2)
    return int(round(score * max(factor, MIN_SPAM_FACTOR) * 10))


def extract_artist(
    artist: dict[str, Any], min_tags: int, area_types: Mapping[str, str] = NO_TYPES
) -> Optional[ArtistRecord]:
    artist_id = str(artist.get("id") or "").strip()
    name = str(artist.get("name") or "").strip()
    if not artist_id or not name:
        return None

    tag_weights: dict[str, float] = {}
    tag_names: dict[str, str] = {}
    genre_weights: dict[str, float] = {}
    # Votes per distinct tag (genre and tag entries often duplicate each other).
    tag_votes: dict[str, float] = {}
    max_raw_votes = 0.0

    for entries, multiplier, is_genre in (
        (_records(artist.get("genres")), 1.5, True),
        (_records(artist.get("tags")), 1.0, False),
    ):
        for entry in entries:
            entry_name = str(entry.get("name") or "").strip()
            count = parse_count(entry.get("count"))
            max_raw_votes = max(max_raw_votes, count)
            # Net-downvoted tags were rejected by the community.
            if count <= 0 or is_noisy_tag(entry_name, name):
                continue
            key = normalize_tag(entry_name)
            if is_genre:
                genre_weights[key] = genre_weights.get(key, 0.0) + count * multiplier
            tag_weights[key] = tag_weights.get(key, 0.0) + count * multiplier
            tag_names.setdefault(key, entry_name)
            tag_votes[key] = max(tag_votes.get(key, 0.0), count)

    if len(tag_weights) < min_tags:
        return None
    # Same choice as primary_genre(): the strongest genre, else the strongest tag.
    main_weights = genre_weights or tag_weights
    main_genre = (
        tag_names[max(main_weights, key=lambda key: (main_weights[key], key))]
        if main_weights
        else ""
    )
    if is_non_artist(artist_id, name, main_genre, tag_votes):
        return None

    rating = artist.get("rating")
    rating_votes = (
        parse_count(rating.get("votes-count")) if isinstance(rating, dict) else 0.0
    )

    life_span = artist.get("life-span")
    if not isinstance(life_span, dict):
        life_span = {}
    ended_value = life_span.get("ended")
    if isinstance(ended_value, str):
        ended = ended_value.casefold() in {"true", "1", "yes"}
    elif ended_value is None:
        ended = parse_year(life_span.get("end")) is not None
    else:
        ended = bool(ended_value)

    city = extract_city(artist, area_types)
    return ArtistRecord(
        artist_id=artist_id,
        name=name,
        artist_type=str(artist.get("type") or ""),
        country=extract_country(artist),
        begin_year=parse_year(life_span.get("begin")),
        end_year=parse_year(life_span.get("end")),
        ended=ended,
        tag_weights=tag_weights,
        tag_names=tag_names,
        genre_weights=genre_weights,
        popularity=popularity_score(tag_votes, max_raw_votes, rating_votes),
        city=city.name,
        city_mbid=city.mbid,
    )


CACHE_FIELDS = (
    "id", "name", "type", "country", "area", "begin-area", "life-span", "genres", "tags", "rating",
)


def _compact_artist(artist: dict[str, Any]) -> dict[str, Any]:
    """Keep only the fields this pipeline reads, so the candidate cache stays small."""
    compact = {key: artist[key] for key in CACHE_FIELDS if key in artist}
    for key in ("area", "begin-area"):
        if key in compact:
            compact[key] = compact_area(compact[key])
    return compact


def stream_dump(input_path: Path) -> Iterator[dict[str, Any]]:
    """Yield artist dicts from mbdump/artist without extracting the archive."""
    member_found = False
    with tarfile.open(input_path, mode="r|xz") as archive:
        for member in archive:
            if member.name.lstrip("./") != "mbdump/artist" or not member.isfile():
                continue
            member_found = True
            member_stream = archive.extractfile(member)
            if member_stream is None:
                raise OSError(f"Could not read tar member {member.name!r}")
            with member_stream:
                for raw_line in tqdm(member_stream, desc="Streaming artists", unit="artists"):
                    try:
                        artist = orjson.loads(raw_line)
                    except orjson.JSONDecodeError:
                        logger.warning("Skipping malformed artist JSON line")
                        continue
                    if isinstance(artist, dict):
                        yield artist
            break
    if not member_found:
        raise FileNotFoundError(
            f"Archive member 'mbdump/artist' was not found in {input_path}"
        )


def read_cache(cache_path: Path) -> Iterator[dict[str, Any]]:
    with gzip.open(cache_path, "rb") as cache_file:
        for raw_line in tqdm(cache_file, desc="Reading candidate cache", unit="artists"):
            artist = orjson.loads(raw_line)
            if isinstance(artist, dict):
                yield artist


def stream_and_cache(input_path: Path, cache_path: Path) -> Iterator[dict[str, Any]]:
    """Stream the dump while writing every tagged artist to a gzip JSONL cache.

    The cache is written to a temporary file and only renamed into place once the
    whole dump has been read, so an interrupted run never leaves a partial cache.
    """
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    temp_path = cache_path.with_name(cache_path.name + ".partial")
    with gzip.open(temp_path, "wb", compresslevel=3) as cache_file:
        for artist in stream_dump(input_path):
            if artist.get("tags") or artist.get("genres"):
                cache_file.write(orjson.dumps(_compact_artist(artist)) + b"\n")
            yield artist
    temp_path.replace(cache_path)
    logger.info("Wrote candidate cache %s", cache_path)


def iter_artists(
    input_path: Path,
    cache_path: Optional[Path],
    test_limit: Optional[int],
) -> Iterator[dict[str, Any]]:
    if cache_path is not None and cache_path.is_file():
        logger.info("Reading candidates from cache %s", cache_path)
        return read_cache(cache_path)
    if not input_path.is_file():
        raise SystemExit(f"Input archive not found: {input_path}")
    logger.info("Streaming artist records from %s", input_path)
    if cache_path is not None and test_limit is None:
        return stream_and_cache(input_path, cache_path)
    return stream_dump(input_path)


def read_top_artists(
    input_path: Path,
    min_tags: int,
    only_groups: bool,
    max_artists: int,
    test_limit: Optional[int],
    cache_path: Optional[Path] = None,
) -> list[ArtistRecord]:
    heap: list[tuple[int, int, str, ArtistRecord]] = []
    matched = 0
    started_at = time.perf_counter()

    for artist in iter_artists(input_path, cache_path, test_limit):
        if only_groups and artist.get("type") != "Group":
            continue
        record = extract_artist(artist, min_tags)
        if record is None:
            continue

        matched += 1
        heap_item = (record.popularity, len(record.tag_weights), record.artist_id, record)
        if len(heap) < max_artists:
            heapq.heappush(heap, heap_item)
        elif heap_item[:3] > heap[0][:3]:
            heapq.heapreplace(heap, heap_item)

        if test_limit is not None and matched >= test_limit:
            break

    records = [item[3] for item in heap]
    records.sort(
        key=lambda record: (-record.popularity, -len(record.tag_weights), record.artist_id)
    )
    logger.info(
        "Selection complete: %s matching artists, retained %s (%.1f seconds)",
        matched,
        len(records),
        time.perf_counter() - started_at,
    )
    return records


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


def genre_family(record: ArtistRecord) -> str:
    """The family carrying the most tag weight; "other" when no tag maps to one."""
    scores: dict[str, float] = {}
    for key, weight in record.tag_weights.items():
        family = tag_family(key)
        if family is not None:
            scores[family] = scores.get(family, 0.0) + weight
    if not scores:
        return "other"
    return max(scores, key=lambda family: (scores[family], family))


class FeatureModel(NamedTuple):
    """What build_feature_matrix learns from the mapped artists, so artists that are
    not on the map (sync_artists.py's Tier 2) can be vectorised in the same space."""

    document_frequency: dict[str, int]
    musical: frozenset[str]
    vectorizer: DictVectorizer
    tfidf: TfidfTransformer


def _feature_rows(model_df: dict[str, int], musical: frozenset[str], records: list[ArtistRecord]) -> list[dict[str, float]]:
    def features(record: ArtistRecord) -> dict[str, float]:
        kept = {
            key: weight * (1.0 if key in musical else NON_MUSICAL_TAG_WEIGHT)
            for key, weight in record.tag_weights.items()
            if model_df.get(key, 0) >= MIN_TAG_ARTISTS
        }
        # Never leave an artist with an empty vector (cosine distance is undefined).
        return kept or dict(record.tag_weights)

    return [features(record) for record in records]


def fit_feature_model(records: list[ArtistRecord]) -> tuple[FeatureModel, csr_matrix]:
    """Sound-focused TF-IDF matrix of artists x tags, plus the model that made it.

    * Tags used by fewer than ``MIN_TAG_ARTISTS`` artists are dropped: their huge
      IDF would push each artist toward an arbitrary, unique direction.
    * Tags that are not musical (not a curated MusicBrainz genre anywhere and not
      matching a genre-family rule, e.g. "british", "female vocalist", "composer")
      are down-weighted, so position reflects sound more than biography.
    """
    document_frequency: dict[str, int] = {}
    genre_vocabulary: set[str] = set()
    for record in records:
        genre_vocabulary.update(record.genre_weights)
        for key in record.tag_weights:
            document_frequency[key] = document_frequency.get(key, 0) + 1

    musical = frozenset(
        key
        for key in document_frequency
        if key in genre_vocabulary or tag_family(key) is not None
    )
    rows = _feature_rows(document_frequency, musical, records)
    vectorizer = DictVectorizer(dtype=np.float32)
    count_matrix = vectorizer.fit_transform(rows)
    np.log1p(count_matrix.data, out=count_matrix.data)
    logger.info(
        "Feature vocabulary: %s tags (%s musical) after dropping tags on < %s artists",
        count_matrix.shape[1],
        sum(1 for key in vectorizer.feature_names_ if key in musical),
        MIN_TAG_ARTISTS,
    )
    tfidf = TfidfTransformer(sublinear_tf=False)
    matrix = tfidf.fit_transform(count_matrix)
    return FeatureModel(document_frequency, musical, vectorizer, tfidf), matrix


def transform_features(model: FeatureModel, records: list[ArtistRecord]) -> csr_matrix:
    """Vectorise more artists with a fitted model (same vocabulary, weights and IDF).

    Tags the model has never seen are ignored, so an artist may get an empty row.
    """
    count_matrix = model.vectorizer.transform(
        _feature_rows(model.document_frequency, model.musical, records)
    )
    np.log1p(count_matrix.data, out=count_matrix.data)
    return model.tfidf.transform(count_matrix).tocsr()


def build_feature_matrix(records: list[ArtistRecord]) -> csr_matrix:
    """The TF-IDF matrix of fit_feature_model, for callers that need only the matrix."""
    return fit_feature_model(records)[1]


def coordinate_frame(coordinates: np.ndarray) -> tuple[np.ndarray, float]:
    """(center, span) that normalize_coordinates uses, so other points can share it."""
    minimum = coordinates.min(axis=0)
    maximum = coordinates.max(axis=0)
    return (minimum + maximum) / 2.0, float(np.max(maximum - minimum))


def apply_frame(coordinates: np.ndarray, center: np.ndarray, span: float) -> np.ndarray:
    if span <= 0:
        return np.zeros_like(coordinates, dtype=np.float64)
    return (coordinates - center) / span * 2000.0


def normalize_coordinates(coordinates: np.ndarray) -> np.ndarray:
    """Center and scale uniformly into [-1000, 1000], preserving the aspect ratio."""
    return apply_frame(coordinates, *coordinate_frame(coordinates))


def unique_rows(matrix: csr_matrix) -> tuple[np.ndarray, np.ndarray]:
    """Collapse identical feature rows before UMAP.

    Artists with exactly the same tags have identical vectors. When a group of them
    is larger than ``UMAP_NEIGHBORS``, every neighbour of every member is a zero-
    distance tie inside the group, so the k-NN graph isolates the group from the
    rest of the map and splits it into arbitrary fragments that drift far apart
    (e.g. 51 bhangra artists spread over a quarter of the map). Embedding each
    distinct profile once keeps duplicates together and connects them to similar
    profiles.

    Returns (representative row indices, inverse) so that
    ``embedding_of_representatives[inverse]`` is the embedding of every row.
    """
    matrix = matrix.tocsr()
    matrix.sort_indices()
    first_row: dict[tuple[bytes, bytes], int] = {}
    representatives: list[int] = []
    inverse = np.empty(matrix.shape[0], dtype=np.int64)
    for row in range(matrix.shape[0]):
        start, end = matrix.indptr[row], matrix.indptr[row + 1]
        key = (
            matrix.indices[start:end].tobytes(),
            np.round(matrix.data[start:end], 6).tobytes(),
        )
        slot = first_row.get(key)
        if slot is None:
            slot = len(representatives)
            first_row[key] = slot
            representatives.append(row)
        inverse[row] = slot
    return np.array(representatives, dtype=np.int64), inverse


def exact_cosine_knn(
    matrix: csr_matrix,
    neighbors: int,
    chunk_size: int = 500,
) -> tuple[np.ndarray, np.ndarray]:
    """Exact k nearest neighbours by cosine distance, self first (UMAP's format).

    UMAP's default approximate search (NN-descent) misses many true neighbours on
    these very sparse tag vectors: recall is ~0.84 overall and ~0.62 for artists
    with only 1-2 tags, and some small communities get only unrelated neighbours
    (e.g. Diljit Dosanjh's approximate neighbours all had similarity 0, so the
    bhangra artists were scattered across the map). A chunked sparse product is
    exact and takes well under a minute.
    """
    normalized = normalize(matrix).tocsr().astype(np.float32)
    transposed = normalized.T.tocsc()
    count = normalized.shape[0]
    indices = np.empty((count, neighbors), dtype=np.int32)
    distances = np.empty((count, neighbors), dtype=np.float32)
    for start in tqdm(range(0, count, chunk_size), desc="Exact neighbours", unit="chunk"):
        stop = min(start + chunk_size, count)
        sims = np.asarray((normalized[start:stop] @ transposed).todense(), dtype=np.float32)
        rows = np.arange(stop - start)
        sims[rows, np.arange(start, stop)] = 2.0  # always rank self first
        candidates = np.argpartition(-sims, neighbors - 1, axis=1)[:, :neighbors]
        order = np.argsort(-np.take_along_axis(sims, candidates, axis=1), axis=1)
        best = np.take_along_axis(candidates, order, axis=1)
        indices[start:stop] = best
        distances[start:stop] = np.clip(1.0 - np.take_along_axis(sims, best, axis=1), 0.0, 2.0)
        distances[start:stop, 0] = 0.0
    return indices, distances


def separate_points(
    coordinates: np.ndarray,
    min_distance: float,
    iterations: int = 150,
    seed: int = 42,
) -> np.ndarray:
    """Push apart points closer than ``min_distance`` while keeping the layout.

    UMAP places artists with near-identical tag profiles on top of each other.
    Each iteration finds every too-close pair and moves both points half of the
    overlap away from each other, so dense clusters expand slightly instead of
    collapsing into a single blob. Coincident points get a seeded random direction.
    """
    points = coordinates.astype(np.float64, copy=True)
    rng = np.random.default_rng(seed)
    for iteration in range(iterations):
        pairs = cKDTree(points).query_pairs(min_distance, output_type="ndarray")
        if len(pairs) == 0:
            logger.info("Overlap removal converged after %s iterations", iteration)
            return points
        first, second = pairs[:, 0], pairs[:, 1]
        delta = points[second] - points[first]
        distance = np.linalg.norm(delta, axis=1)
        coincident = distance < 1e-9
        if coincident.any():
            angles = rng.uniform(0.0, 2.0 * np.pi, int(coincident.sum()))
            delta[coincident] = np.column_stack((np.cos(angles), np.sin(angles)))
            distance[coincident] = 1.0
        push = delta / distance[:, None] * ((min_distance - distance) / 2.0)[:, None]
        # Damped so points involved in many pairs do not overshoot.
        push *= 0.6
        movement = np.zeros_like(points)
        np.add.at(movement, first, -push)
        np.add.at(movement, second, push)
        points += movement
    remaining = len(cKDTree(points).query_pairs(min_distance * 0.75))
    logger.info(
        "Overlap removal stopped after %s iterations; %s pairs within %.2f remain",
        iterations,
        remaining,
        min_distance * 0.75,
    )
    return points


def separate_points_on_sphere(
    vectors: np.ndarray,
    min_angle: float,
    iterations: int = 150,
    seed: int = 42,
) -> np.ndarray:
    """Sphere version of separate_points: push apart unit vectors closer than
    ``min_angle`` radians, re-normalising onto the unit sphere after every step.

    At these tiny separations the chord length equals the angle to within 1e-7,
    so a 3D KD-tree on the unit vectors finds the too-close pairs.
    """
    points = vectors / np.linalg.norm(vectors, axis=1, keepdims=True)
    rng = np.random.default_rng(seed)
    for iteration in range(iterations):
        pairs = cKDTree(points).query_pairs(min_angle, output_type="ndarray")
        if len(pairs) == 0:
            logger.info("Sphere overlap removal converged after %s iterations", iteration)
            return points
        first, second = pairs[:, 0], pairs[:, 1]
        delta = points[second] - points[first]
        distance = np.linalg.norm(delta, axis=1)
        coincident = distance < 1e-12
        if coincident.any():
            random = rng.normal(size=(int(coincident.sum()), 3))
            delta[coincident] = random
            distance[coincident] = np.linalg.norm(random, axis=1)
        push = delta / distance[:, None] * ((min_angle - distance) / 2.0)[:, None] * 0.6
        movement = np.zeros_like(points)
        np.add.at(movement, first, -push)
        np.add.at(movement, second, push)
        points = points + movement
        points /= np.linalg.norm(points, axis=1, keepdims=True)
    remaining = len(cKDTree(points).query_pairs(min_angle * 0.75))
    logger.info(
        "Sphere overlap removal stopped after %s iterations; %s pairs within %.2e rad remain",
        iterations,
        remaining,
        min_angle * 0.75,
    )
    return points


def wrap_plane_onto_sphere(coordinates: np.ndarray, density_blend: float) -> np.ndarray:
    """Wrap the 2D map onto the unit sphere; returns unit vectors.

    Inverse Lambert azimuthal equal-area projection: the map's centre faces the
    viewer (on the equator, at longitude 0), each artist keeps its direction from
    the centre, and distance from the centre becomes the angle around the globe,
    so the map's outer edge meets at the back. ``density_blend`` (0..1) mixes the
    plain equal-area radius with a rank-equalised one: 0 keeps the dense core on a
    small front patch, 1 spreads artists evenly front to back. Both are monotonic in
    distance from the centre, so neighbourhoods are preserved.
    """
    centred = coordinates - np.median(coordinates, axis=0)
    radius = np.linalg.norm(centred, axis=1)
    direction = np.arctan2(centred[:, 1], centred[:, 0])
    area_plain = (radius / (radius.max() * 1.0001)) ** 2
    area_even = (np.argsort(np.argsort(radius)) + 0.5) / len(radius)
    area = (1.0 - density_blend) * area_plain + density_blend * area_even
    angle = 2.0 * np.arcsin(np.sqrt(np.clip(area, 0.0, 1.0)))
    return np.column_stack(
        (
            np.cos(angle),
            np.sin(angle) * np.cos(direction),
            np.sin(angle) * np.sin(direction),
        )
    )


def unit_vectors_to_lat_lon(vectors: np.ndarray) -> np.ndarray:
    """Unit vectors -> [latitude, longitude] in degrees."""
    latitude = np.degrees(np.arcsin(np.clip(vectors[:, 2], -1.0, 1.0)))
    longitude = np.degrees(np.arctan2(vectors[:, 1], vectors[:, 0]))
    return np.column_stack((latitude, longitude))


def build_sphere_map(plane_points_path: Path, output_dir: Path) -> None:
    """Write output/map_points_sphere.json (lat/lon for the 3D globe view).

    Derived from the published 2D map rather than a separate embedding, so the globe
    and the flat map always agree on who sits near whom, and building it can never
    change the 2D outputs. Measured against the 2D map (scale-free metrics):
    neighbour preservation 0.302 vs 0.305 and similar artists among the 15 nearest
    dots 38.5% vs 39.0%, while using 58% of the globe (36% with a plain wrap).

    UMAP's own spherical mode (output_metric="haversine") was tried and rejected:
    in umap-learn 0.5.x it scattered the artists almost uniformly (neighbour
    preservation 0.05), even when initialised from this wrapped layout.
    """
    started = time.perf_counter()
    if not plane_points_path.is_file():
        raise SystemExit(
            f"2D map not found: {plane_points_path} (build it first, without --embedding sphere)"
        )
    points = orjson.loads(plane_points_path.read_bytes())
    coordinates = np.array([[point["x"], point["y"]] for point in points], dtype=np.float64)
    vectors = separate_points_on_sphere(
        wrap_plane_onto_sphere(coordinates, SPHERE_DENSITY_BLEND), SPHERE_MIN_SEPARATION
    )
    lat_lon = unit_vectors_to_lat_lon(vectors)
    output_dir.mkdir(parents=True, exist_ok=True)
    path = output_dir / "map_points_sphere.json"
    # Compact format: one flat [lon, lat, lon, lat, ...] list in map_points.json order
    # (no repeated ids), 4 decimals (~11 m on the globe, far below the 0.034 degree
    # minimum spacing). "first"/"last"/"count" let the frontend verify the order.
    flat: list[float] = []
    for index in range(len(points)):
        flat.append(round(float(lat_lon[index, 1]), 4))
        flat.append(round(float(lat_lon[index, 0]), 4))
    path.write_bytes(
        orjson.dumps(
            {
                "version": 2,
                "count": len(points),
                "first": points[0]["id"],
                "last": points[-1]["id"],
                "lonLat": flat,
            }
        )
    )
    logger.info(
        "Sphere map complete (%.1f seconds): %s (%s bytes)",
        time.perf_counter() - started,
        path,
        path.stat().st_size,
    )


def career_start(record: ArtistRecord) -> tuple[Optional[int], bool]:
    """Year the act started, for the frontend's Era filter.

    Groups and other entities: the MusicBrainz begin year (formation). Persons:
    MusicBrainz stores the birth year, so the start is estimated as birth year +
    PERSON_DEBUT_AGE, capped at the current year, and flagged as estimated.
    """
    if record.begin_year is None:
        return None, False
    if record.artist_type == "Person":
        return min(record.begin_year + PERSON_DEBUT_AGE, CURRENT_YEAR), True
    return record.begin_year, False


def primary_genre(record: ArtistRecord) -> str:
    weights = record.genre_weights or record.tag_weights
    best_key = max(weights, key=lambda key: (weights[key], key))
    return record.tag_names[best_key]


def postgres_text_array(tags: list[str]) -> str:
    escaped = (
        '"' + tag.replace("\\", "\\\\").replace('"', '\\"') + '"'
        for tag in tags
    )
    return "{" + ",".join(escaped) + "}"


def ordered_tags(record: ArtistRecord) -> list[str]:
    keys = sorted(
        record.tag_weights,
        key=lambda key: (-record.tag_weights[key], key),
    )
    return [record.tag_names[key] for key in keys]


def similar_artists(
    tfidf_matrix: csr_matrix,
    records: list[ArtistRecord],
    count: int = SIMILAR_ARTISTS,
    chunk_size: int = 500,
    candidate_count: Optional[int] = None,
) -> list[list[str]]:
    """Most similar artists by cosine similarity of the full TF-IDF tag vectors.

    The 2D map is a lossy projection, so the "similar artists" list is computed in
    the original tag space. Among the ``SIMILAR_CANDIDATES`` closest artists, a
    small popularity bonus favours recognisable names over obscure exact matches.

    ``candidate_count``: only the first that many rows can be suggested (the mapped
    artists, when sync_artists.py adds unmapped ones below them); default all.
    """
    matrix = normalize(tfidf_matrix).tocsr().astype(np.float32)
    candidates_total = matrix.shape[0] if candidate_count is None else candidate_count
    transposed = matrix[:candidates_total].T.tocsc()
    popularity_bonus = SIMILAR_POPULARITY_WEIGHT * np.log10(
        np.array(
            [record.popularity for record in records[:candidates_total]], dtype=np.float64
        )
        + 1.0
    )
    shortlist = min(SIMILAR_CANDIDATES, candidates_total - 1)
    results: list[list[str]] = []
    for start in tqdm(range(0, matrix.shape[0], chunk_size), desc="Similar artists", unit="chunk"):
        stop = min(start + chunk_size, matrix.shape[0])
        sims = np.asarray((matrix[start:stop] @ transposed).todense(), dtype=np.float64)
        own = np.arange(start, stop)
        inside = own < candidates_total
        sims[np.arange(stop - start)[inside], own[inside]] = -np.inf
        candidates = np.argpartition(-sims, shortlist, axis=1)[:, :shortlist]
        for row, columns in enumerate(candidates):
            columns = columns[sims[row, columns] > 0]
            scores = sims[row, columns] + popularity_bonus[columns]
            best = columns[np.argsort(-scores)[:count]]
            results.append([records[index].artist_id for index in best])
    return results


def map_point(record: ArtistRecord, x: float, y: float) -> dict[str, Any]:
    """One entry of web/public/map_points.json (keys documented at ARTIST_TYPE_CODES)."""
    point: dict[str, Any] = {
        "id": record.artist_id,
        "name": record.name,
        "x": x,
        "y": y,
        "g": primary_genre(record),
        "f": genre_family(record),
        "p": record.popularity,
    }
    if record.country:
        point["c"] = record.country
    type_code = ARTIST_TYPE_CODES.get(record.artist_type)
    if type_code:
        point["t"] = type_code
    if record.ended:
        point["d"] = 1
    start_year, estimated = career_start(record)
    if start_year is not None:
        point["b"] = start_year
        if estimated:
            point["e"] = 1
    return point


def metadata_row(record: ArtistRecord, x: float, y: float, similar: list[str]) -> tuple[Any, ...]:
    """One row of the metadata CSV, in CSV_COLUMNS order (public.bands columns)."""
    return (
        record.artist_id,
        record.name,
        record.artist_type,
        record.country,
        record.begin_year if record.begin_year is not None else "",
        record.end_year if record.end_year is not None else "",
        "true" if record.ended else "false",
        primary_genre(record),
        postgres_text_array(ordered_tags(record)),
        x,
        y,
        record.popularity,
        postgres_text_array(similar),
    )


def export_outputs(
    records: list[ArtistRecord],
    coordinates: np.ndarray,
    output_dir: Path,
    similar: list[list[str]],
) -> tuple[Path, Path, Path]:
    output_dir.mkdir(parents=True, exist_ok=True)
    json_path = output_dir / "map_points.json"
    gzip_path = output_dir / "map_points.json.gz"
    csv_path = output_dir / "bands_metadata.csv"
    started_at = time.perf_counter()

    with json_path.open("wb") as json_file, gzip.open(
        gzip_path, "wb", compresslevel=6
    ) as gzip_file, csv_path.open("w", encoding="utf-8", newline="") as csv_file:
        csv_writer = csv.writer(csv_file, lineterminator="\n")
        csv_writer.writerow(CSV_COLUMNS)
        json_file.write(b"[")
        gzip_file.write(b"[")

        for index, record in enumerate(records):
            x, y = float(coordinates[index, 0]), float(coordinates[index, 1])
            encoded = orjson.dumps(map_point(record, x, y))
            if index:
                json_file.write(b",")
                gzip_file.write(b",")
            json_file.write(encoded)
            gzip_file.write(encoded)
            csv_writer.writerow(metadata_row(record, x, y, similar[index]))

        json_file.write(b"]")
        gzip_file.write(b"]")

    logger.info(
        "Export complete: %s rows in %.1f seconds",
        len(records),
        time.perf_counter() - started_at,
    )
    return json_path, gzip_path, csv_path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=Path("data/artist.tar.xz"))
    parser.add_argument("--min-tags", type=int, default=2)
    parser.add_argument("--only-groups", action="store_true")
    parser.add_argument("--max-artists", type=int, default=75000)
    parser.add_argument("--test-limit", type=int)
    parser.add_argument("--output-dir", type=Path, default=Path("output"))
    parser.add_argument(
        "--cache",
        type=Path,
        default=Path("output/artist_candidates.jsonl.gz"),
        help="Compact gzip JSONL of tagged artists. Read instead of the dump when it "
        "exists; written on a full (non --test-limit) stream otherwise.",
    )
    parser.add_argument(
        "--embedding",
        choices=("plane", "sphere"),
        default="plane",
        help="plane (default): the 2D map, metadata CSV and similar artists. sphere: "
        "wrap the 2D map (--plane-points) onto a globe and write only "
        "map_points_sphere.json for the 3D view; the 2D outputs are not touched.",
    )
    parser.add_argument(
        "--plane-points",
        type=Path,
        default=Path("output/map_points.json"),
        help="2D map read by --embedding sphere.",
    )
    parser.add_argument(
        "--umap-input",
        choices=("tfidf", "svd"),
        default="tfidf",
        help="UMAP input: the sparse TF-IDF matrix (default, best neighbour "
        "preservation) or a TruncatedSVD reduction to %d dimensions." % SVD_COMPONENTS,
    )
    parser.add_argument(
        "--no-cache",
        action="store_true",
        help="Always stream the dump and do not read or write the candidate cache.",
    )
    args = parser.parse_args()
    if args.min_tags < 1:
        parser.error("--min-tags must be at least 1")
    if args.max_artists < 1:
        parser.error("--max-artists must be at least 1")
    if args.test_limit is not None and args.test_limit < 1:
        parser.error("--test-limit must be at least 1")
    return args


def main() -> None:
    args = parse_args()
    if args.embedding == "sphere":
        build_sphere_map(args.plane_points, args.output_dir)
        return
    records = read_top_artists(
        input_path=args.input,
        min_tags=args.min_tags,
        only_groups=args.only_groups,
        max_artists=args.max_artists,
        test_limit=args.test_limit,
        cache_path=None if args.no_cache else args.cache,
    )
    if len(records) < 2:
        raise ValueError(f"Need at least 2 matching artists; found {len(records)}")

    if len(records) <= SVD_COMPONENTS:
        raise ValueError(
            f"TruncatedSVD needs more than {SVD_COMPONENTS} artists; found {len(records)}"
        )

    matrix_started = time.perf_counter()
    logger.info("Building sparse weighted TF-IDF matrix")
    tfidf_matrix = build_feature_matrix(records)
    logger.info(
        "TF-IDF matrix: %s artists x %s tags (%.1f seconds)",
        tfidf_matrix.shape[0],
        tfidf_matrix.shape[1],
        time.perf_counter() - matrix_started,
    )
    if tfidf_matrix.shape[1] <= SVD_COMPONENTS:
        raise ValueError(
            f"TruncatedSVD needs more than {SVD_COMPONENTS} tag features; "
            f"found {tfidf_matrix.shape[1]}"
        )

    if args.umap_input == "svd":
        svd_started = time.perf_counter()
        logger.info("Running TruncatedSVD with %s components", SVD_COMPONENTS)
        umap_input: Any = TruncatedSVD(
            n_components=SVD_COMPONENTS,
            random_state=42,
            algorithm="arpack",
        ).fit_transform(tfidf_matrix)
        if not np.isfinite(umap_input).all():
            raise ValueError("TruncatedSVD produced non-finite coordinates")
        logger.info(
            "SVD complete: %s artists x %s dimensions (%.1f seconds)",
            umap_input.shape[0],
            umap_input.shape[1],
            time.perf_counter() - svd_started,
        )
    else:
        # UMAP's cosine metric works on the sparse matrix directly. Measured against
        # full TF-IDF neighbours, this keeps 0.28 of each artist's 15 most similar
        # artists among its 15 nearest map neighbours, vs 0.16 via SVD-50.
        umap_input = tfidf_matrix

    umap_started = time.perf_counter()
    representatives, inverse = unique_rows(tfidf_matrix)
    logger.info(
        "Running UMAP on the %s representation: %s distinct tag profiles for %s artists",
        args.umap_input,
        len(representatives),
        tfidf_matrix.shape[0],
    )
    knn = None
    if args.umap_input == "tfidf":
        knn_started = time.perf_counter()
        knn = exact_cosine_knn(tfidf_matrix[representatives], UMAP_NEIGHBORS)
        logger.info("Exact neighbours computed (%.1f seconds)", time.perf_counter() - knn_started)
    unique_embedding = umap.UMAP(
        n_components=2,
        metric="cosine",
        n_neighbors=UMAP_NEIGHBORS,
        min_dist=UMAP_MIN_DIST,
        spread=UMAP_SPREAD,
        low_memory=True,
        random_state=42,
        precomputed_knn=knn if knn is not None else (None, None, None),
    ).fit_transform(umap_input[representatives])
    # Artists with identical tag profiles share their representative's position;
    # separate_points then fans them out into a tight group.
    embedding = unique_embedding[inverse]
    if not np.isfinite(embedding).all():
        raise ValueError("UMAP produced non-finite coordinates")
    coordinates = np.round(
        separate_points(normalize_coordinates(embedding), MIN_POINT_DISTANCE), 2
    )
    logger.info("UMAP complete (%.1f seconds)", time.perf_counter() - umap_started)

    similar_started = time.perf_counter()
    similar = similar_artists(tfidf_matrix, records)
    logger.info("Similar artists computed (%.1f seconds)", time.perf_counter() - similar_started)

    json_path, gzip_path, csv_path = export_outputs(
        records, coordinates, args.output_dir, similar
    )
    for path in (json_path, gzip_path, csv_path):
        logger.info("Output: %s (%s bytes)", path, path.stat().st_size)


if __name__ == "__main__":
    main()
