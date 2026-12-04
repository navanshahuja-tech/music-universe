export type RGB = [number, number, number]

export type GenreFamily = {
  id: string
  label: string
  color: RGB
}

/**
 * Broad genre families assigned by build_musicbrainz_map.py (`f` in map_points.json).
 * Colors are chosen to stay distinct from each other on the dark map.
 */
export const GENRE_FAMILIES: readonly GenreFamily[] = [
  { id: 'rock', label: 'Rock', color: [104, 222, 196] },
  { id: 'metal', label: 'Metal', color: [236, 84, 84] },
  { id: 'punk', label: 'Punk & Hardcore', color: [255, 145, 77] },
  { id: 'pop', label: 'Pop', color: [255, 125, 196] },
  { id: 'electronic', label: 'Electronic & Dance', color: [88, 166, 255] },
  { id: 'hiphop', label: 'Hip Hop', color: [246, 207, 88] },
  { id: 'rnb', label: 'R&B, Soul & Funk', color: [205, 132, 255] },
  { id: 'jazz', label: 'Jazz', color: [255, 196, 140] },
  { id: 'blues', label: 'Blues', color: [96, 128, 232] },
  { id: 'classical', label: 'Classical', color: [238, 228, 196] },
  { id: 'folk', label: 'Folk & Country', color: [158, 214, 104] },
  { id: 'ambient', label: 'Ambient & Experimental', color: [142, 146, 255] },
  { id: 'soundtrack', label: 'Soundtrack & Game', color: [110, 224, 245] },
  { id: 'reggae', label: 'Reggae & Ska', color: [52, 196, 118] },
  { id: 'latin', label: 'Latin', color: [255, 104, 128] },
  { id: 'world', label: 'World & Traditional', color: [212, 176, 120] },
]

export const OTHER_FAMILY: GenreFamily = {
  id: 'other',
  label: 'Other',
  color: [121, 135, 153],
}

const FAMILIES_BY_ID = new Map(
  [...GENRE_FAMILIES, OTHER_FAMILY].map((family) => [family.id, family]),
)

export function familyOf(id: string | undefined): GenreFamily {
  return (id && FAMILIES_BY_ID.get(id)) || OTHER_FAMILY
}

export function rgb(color: RGB): string {
  return `rgb(${color.join(',')})`
}

/**
 * Isolate a whole family ("metal"), a single subgenre ("black metal") or the artists
 * announced for a festival (`ids` = MusicBrainz ids from festivals.json).
 */
export type GenreFilter =
  | { kind: 'family' | 'genre'; value: string }
  | { kind: 'festival'; value: string; ids: ReadonlySet<string> }
  | { kind: 'favourites'; value: 'favourites'; ids: ReadonlySet<string> }
  | null

export function matchesFilter(
  band: { id: string; f?: string; g: string },
  filter: GenreFilter,
): boolean {
  if (!filter) return true
  if (filter.kind === 'festival' || filter.kind === 'favourites') return filter.ids.has(band.id)
  return filter.kind === 'family' ? (band.f ?? 'other') === filter.value : band.g === filter.value
}

export function filterKey(filter: GenreFilter): string {
  return filter ? `${filter.kind}:${filter.value}` : ''
}
