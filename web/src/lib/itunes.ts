/**
 * iTunes Search API client for 30-second audio previews and album artwork.
 * Free, keyless and CORS-enabled (`access-control-allow-origin: *`).
 */

export type TrackPreview = {
  trackId: number
  /** Found through the artist's most-played live songs (the overview's fallback). */
  fromLive?: boolean
  trackName: string
  collectionName: string
  previewUrl: string
  trackViewUrl: string
  /** 300×300 album artwork. */
  artworkUrl: string
}

type ITunesResult = {
  trackId?: number
  trackName?: string
  artistName?: string
  collectionName?: string
  previewUrl?: string
  trackViewUrl?: string
  artworkUrl100?: string
}

/** iTunes couldn't be asked (offline, or it limits requests): not the same as "none". */
export class PreviewsUnavailable extends Error {}

const MAX_PREVIEWS = 3
const cache = new Map<string, TrackPreview[]>()

/** Unicode hyphens (map names use U+2010, e.g. "blink‐182") become "-". */
export function normalizeHyphens(value: string): string {
  return value.replace(/[‐-―−]/g, '-')
}

/** Case-, accent- and hyphen-insensitive form used for artist-name matching. */
function normalizeArtist(value: string): string {
  return normalizeHyphens(value)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Top preview tracks for a band. Results must have a `previewUrl` and an artist name
 * that matches: exact matches first, then names containing the band as whole words
 * (so "Mono" does not match "Monolord", but "Diljit Dosanjh" matches "Daddy Yankee &
 * Diljit Dosanjh"). Deduplicated by track name; at most 3. Successful lookups are
 * cached per band; failures throw PreviewsUnavailable and are not cached. Aborts are
 * rethrown.
 */
export async function fetchBandPreviews(
  bandName: string,
  signal?: AbortSignal,
): Promise<TrackPreview[]> {
  const key = bandName.toLowerCase()
  const cached = cache.get(key)
  if (cached) return cached

  const term = normalizeHyphens(bandName).trim()
  if (!term) return []
  const url =
    `https://itunes.apple.com/search?term=${encodeURIComponent(term)}` +
    '&entity=song&attribute=artistTerm&limit=10'

  let results: ITunesResult[]
  try {
    const response = await fetch(url, { signal })
    if (!response.ok) throw new PreviewsUnavailable(`iTunes ${response.status}`)
    const body = (await response.json()) as { results?: ITunesResult[] }
    results = Array.isArray(body.results) ? body.results : []
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw error instanceof PreviewsUnavailable ? error : new PreviewsUnavailable('iTunes unreachable')
  }

  const wanted = normalizeArtist(bandName)
  const wholeWord = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(wanted)}($|[^\\p{L}\\p{N}])`, 'u')
  const exact: ITunesResult[] = []
  const partial: ITunesResult[] = []
  for (const result of results) {
    if (!result.previewUrl || !result.trackName || !result.artistName) continue
    const artist = normalizeArtist(result.artistName)
    if (artist === wanted) exact.push(result)
    else if (wholeWord.test(artist)) partial.push(result)
  }

  const seen = new Set<string>()
  const previews: TrackPreview[] = []
  for (const result of [...exact, ...partial]) {
    const title = result.trackName!.toLocaleLowerCase()
    if (seen.has(title)) continue
    seen.add(title)
    previews.push({
      trackId: result.trackId ?? previews.length,
      trackName: result.trackName!,
      collectionName: result.collectionName ?? '',
      previewUrl: result.previewUrl!,
      trackViewUrl: result.trackViewUrl ?? '',
      artworkUrl: (result.artworkUrl100 ?? '').replace('100x100bb', '300x300bb'),
    })
    if (previews.length >= MAX_PREVIEWS) break
  }

  cache.set(key, previews)
  return previews
}

const songCache = new Map<string, TrackPreview | null>()

/** Lowercase letters and digits only, for loose song-title matching. */
function titleKey(value: string): string {
  return normalizeArtist(value)
    .replace(/\s*[([].*?[)\]]\s*/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/**
 * A 30-second preview of one song by an artist (for the Live tab's most-played list).
 * The artist must match as in fetchBandPreviews; the title must match once bracketed
 * parts such as "(Remastered 2009)" are ignored. Returns null when nothing matches.
 * Results, including misses, are cached; network failures return null uncached.
 */
export async function fetchSongPreview(
  bandName: string,
  songName: string,
  signal?: AbortSignal,
): Promise<TrackPreview | null> {
  const key = `${bandName.toLowerCase()}|${titleKey(songName)}`
  if (songCache.has(key)) return songCache.get(key) ?? null
  const wantedTitle = titleKey(songName)
  const term = `${normalizeHyphens(bandName)} ${songName}`.trim()
  if (!wantedTitle || !term) return null

  let results: ITunesResult[]
  try {
    const response = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=15`,
      { signal },
    )
    if (!response.ok) return null
    const body = (await response.json()) as { results?: ITunesResult[] }
    results = Array.isArray(body.results) ? body.results : []
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return null
  }

  const wanted = normalizeArtist(bandName)
  const wholeWord = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(wanted)}($|[^\\p{L}\\p{N}])`, 'u')
  const match = results.find(
    (result) =>
      result.previewUrl &&
      result.trackName &&
      result.artistName &&
      wholeWord.test(normalizeArtist(result.artistName)) &&
      titleKey(result.trackName) === wantedTitle,
  )
  const preview: TrackPreview | null = match
    ? {
        trackId: match.trackId ?? 0,
        trackName: match.trackName!,
        collectionName: match.collectionName ?? '',
        previewUrl: match.previewUrl!,
        trackViewUrl: match.trackViewUrl ?? '',
        artworkUrl: (match.artworkUrl100 ?? '').replace('100x100bb', '300x300bb'),
      }
    : null
  songCache.set(key, preview)
  return preview
}

/** Most-played live songs tried when an artist has no previews of its own. */
const LIVE_SONGS_TRIED = 5

/**
 * Previews of an artist's most-played live songs, in setlist order, for when
 * fetchBandPreviews finds none (its top results can all belong to someone else, as
 * with Steven Wilson and a "Steven Wilson Remix" album). At most 3. Aborts are rethrown.
 */
export async function fetchLivePreviews(
  bandName: string,
  songNames: readonly string[],
  signal?: AbortSignal,
): Promise<TrackPreview[]> {
  const found = await Promise.all(
    songNames.slice(0, LIVE_SONGS_TRIED).map((name) => fetchSongPreview(bandName, name, signal)),
  )
  const seen = new Set<string>()
  const previews: TrackPreview[] = []
  for (const track of found) {
    if (!track || seen.has(track.previewUrl)) continue
    seen.add(track.previewUrl)
    previews.push({ ...track, fromLive: true })
    if (previews.length >= MAX_PREVIEWS) break
  }
  return previews
}
