/**
 * Turns setlist.fm "artist setlists" pages into the compact summary the Live tab shows.
 * Pure functions only, so they can be tested without the network.
 */

export type SetlistSong = {
  name?: string
  tape?: boolean
  cover?: { name?: string }
}

export type Setlist = {
  id?: string
  eventDate?: string
  url?: string
  tour?: { name?: string }
  venue?: {
    name?: string
    city?: { name?: string; country?: { code?: string; name?: string } }
  }
  artist?: { name?: string; url?: string }
  sets?: { set?: { song?: SetlistSong[] }[] }
}

export type SetlistPage = {
  total?: number
  itemsPerPage?: number
  page?: number
  setlist?: Setlist[]
}

export type RecentShow = {
  date: string | null
  venue: string
  city: string
  country: string
  countryCode: string
  tour: string | null
  songs: number
  url: string | null
}

export type TopSong = {
  name: string
  count: number
  cover: boolean
  coverOf: string | null
}

export type LiveSummary = {
  status: 'ok'
  total: number
  sampleSize: number
  from: string | null
  to: string | null
  recent: RecentShow[]
  topSongs: TopSong[]
  artistUrl: string | null
  statsUrl: string | null
}

/** Most-played songs are counted over at most this many shows (two API pages). */
export const SAMPLE_SHOWS = 40
const RECENT_SHOWS = 10
const TOP_SONGS = 10

/** "23-08-2026" → "2026-08-23"; anything else → null. */
export function isoDate(eventDate: string | undefined): string | null {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(eventDate ?? '')
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null
}

/** Songs actually played in a setlist: no tape (intro music) and no blank names. */
export function playedSongs(setlist: Setlist): SetlistSong[] {
  const songs: SetlistSong[] = []
  for (const set of setlist.sets?.set ?? []) {
    for (const song of set.song ?? []) {
      if (song.tape || !song.name?.trim()) continue
      songs.push(song)
    }
  }
  return songs
}

/** Key that merges spelling variants: case, quotes, dashes, punctuation, spacing. */
export function songKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export function statsUrl(artistUrl: string | undefined): string | null {
  if (!artistUrl) return null
  return artistUrl.includes('/setlists/') ? artistUrl.replace('/setlists/', '/stats/') : null
}

export function summarise(pages: SetlistPage[]): LiveSummary {
  const setlists = pages.flatMap((page) => page.setlist ?? [])
  const total = pages[0]?.total ?? setlists.length

  const recent: RecentShow[] = setlists.slice(0, RECENT_SHOWS).map((setlist) => ({
    date: isoDate(setlist.eventDate),
    venue: setlist.venue?.name?.trim() || 'Unknown venue',
    city: setlist.venue?.city?.name?.trim() ?? '',
    country: setlist.venue?.city?.country?.name?.trim() ?? '',
    countryCode: setlist.venue?.city?.country?.code?.trim() ?? '',
    tour: setlist.tour?.name?.trim() || null,
    songs: playedSongs(setlist).length,
    url: setlist.url ?? null,
  }))

  // Count each song once per show, over the latest shows that have songs.
  const sample = setlists.slice(0, SAMPLE_SHOWS).filter((setlist) => playedSongs(setlist).length)
  const counts = new Map<
    string,
    { count: number; spellings: Map<string, number>; coverOf: string | null; order: number }
  >()
  for (const setlist of sample) {
    const seen = new Set<string>()
    for (const song of playedSongs(setlist)) {
      const name = song.name!.trim()
      const key = songKey(name)
      if (!key || seen.has(key)) continue
      seen.add(key)
      let entry = counts.get(key)
      if (!entry) {
        entry = { count: 0, spellings: new Map(), coverOf: null, order: counts.size }
        counts.set(key, entry)
      }
      entry.count += 1
      entry.spellings.set(name, (entry.spellings.get(name) ?? 0) + 1)
      if (song.cover?.name && !entry.coverOf) entry.coverOf = song.cover.name.trim()
    }
  }
  const topSongs: TopSong[] = [...counts.values()]
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, TOP_SONGS)
    .map((entry) => {
      const name = [...entry.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0]
      return { name, count: entry.count, cover: entry.coverOf !== null, coverOf: entry.coverOf }
    })

  const dates = sample.map((setlist) => isoDate(setlist.eventDate)).filter((d): d is string => !!d)
  dates.sort()
  const artistUrl = setlists.find((setlist) => setlist.artist?.url)?.artist?.url ?? null

  return {
    status: 'ok',
    total,
    sampleSize: sample.length,
    from: dates[0] ?? null,
    to: dates[dates.length - 1] ?? null,
    recent,
    topSongs,
    artistUrl,
    statsUrl: statsUrl(artistUrl ?? undefined),
  }
}
