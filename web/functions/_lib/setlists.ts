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
  /** Announced shows dated after today, soonest first. */
  upcoming: RecentShow[]
  recent: RecentShow[]
  topSongs: TopSong[]
  artistUrl: string | null
  statsUrl: string | null
}

/** Most-played songs are counted over at most this many shows (two API pages). */
export const SAMPLE_SHOWS = 40
const RECENT_SHOWS = 10
const UPCOMING_SHOWS = 5
const TOP_SONGS = 10

/** "23-08-2026" → "2026-08-23"; anything else (including "00-00-2026") → null. */
export function isoDate(eventDate: unknown): string | null {
  const match = typeof eventDate === 'string' ? /^(\d{2})-(\d{2})-(\d{4})$/.exec(eventDate) : null
  if (!match) return null
  const [, day, month, year] = match
  if (+month < 1 || +month > 12 || +day < 1 || +day > 31) return null
  return `${year}-${month}-${day}`
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** Songs actually played in a setlist: no tape (intro music) and no blank names. */
export function playedSongs(setlist: Setlist): SetlistSong[] {
  const songs: SetlistSong[] = []
  // Fan-entered data: guard every level, so one odd setlist can't break the summary.
  const sets = Array.isArray(setlist.sets?.set) ? setlist.sets.set : []
  for (const set of sets) {
    const list = Array.isArray(set?.song) ? set.song : []
    for (const song of list) {
      if (!song || song.tape || !text(song.name)) continue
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

function toShow(setlist: Setlist): RecentShow {
  return {
    date: isoDate(setlist.eventDate),
    venue: text(setlist.venue?.name) || 'Unknown venue',
    city: text(setlist.venue?.city?.name),
    country: text(setlist.venue?.city?.country?.name),
    countryCode: text(setlist.venue?.city?.country?.code),
    tour: text(setlist.tour?.name) || null,
    songs: playedSongs(setlist).length,
    url: typeof setlist.url === 'string' ? setlist.url : null,
  }
}

/**
 * `today` is an ISO date ("2026-12-05"); shows after it are listed as upcoming and
 * kept out of the recent list and the most-played sample.
 */
export function summarise(
  pages: SetlistPage[],
  today: string = new Date().toISOString().slice(0, 10),
): LiveSummary {
  const setlists = pages.flatMap((page) => (Array.isArray(page?.setlist) ? page.setlist : []))
  const total = typeof pages[0]?.total === 'number' ? pages[0].total : setlists.length
  const isUpcoming = (setlist: Setlist) => {
    const date = isoDate(setlist.eventDate)
    return date !== null && date > today
  }
  const past = setlists.filter((setlist) => !isUpcoming(setlist))

  const upcoming = setlists
    .filter(isUpcoming)
    .map(toShow)
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
    .slice(0, UPCOMING_SHOWS)
  const recent = past.slice(0, RECENT_SHOWS).map(toShow)

  // Count each song once per show, over the latest shows that have songs.
  const sample = past.slice(0, SAMPLE_SHOWS).filter((setlist) => playedSongs(setlist).length)
  const counts = new Map<
    string,
    { count: number; spellings: Map<string, number>; coverOf: string | null; order: number }
  >()
  for (const setlist of sample) {
    const seen = new Set<string>()
    for (const song of playedSongs(setlist)) {
      const name = text(song.name)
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
      if (text(song.cover?.name) && !entry.coverOf) entry.coverOf = text(song.cover?.name)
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
  const artistUrl = text(setlists.find((setlist) => text(setlist.artist?.url))?.artist?.url) || null

  return {
    status: 'ok',
    total,
    sampleSize: sample.length,
    from: dates[0] ?? null,
    to: dates[dates.length - 1] ?? null,
    upcoming,
    recent,
    topSongs,
    artistUrl,
    statsUrl: statsUrl(artistUrl ?? undefined),
  }
}
