import type { MapPoint } from '../mapLayers'

/** A search hit (also the shape the old Supabase `search_bands` RPC returned). */
export type SearchResult = {
  id: string
  name: string
  primary_genre: string
  x: number
  y: number
  popularity: number
  /** The English spelling that matched, when the name itself didn't. */
  alias?: string
}

/** English spellings of names in other scripts, by artist id (map_aliases.json). */
export type Aliases = Readonly<Record<string, readonly string[]>>

/** Letters that don't decompose into a plain letter plus an accent. */
const PLAIN_LETTERS: Record<string, string> = {
  ø: 'o', đ: 'd', ð: 'd', ł: 'l', ħ: 'h', ŧ: 't', ı: 'i', æ: 'ae', œ: 'oe', ß: 'ss', þ: 'th',
}

/** Lower-case, accent-free form of a name, for matching. */
export function normalizeName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[øđðłħŧıæœßþ]/g, (letter) => PLAIN_LETTERS[letter])
    .trim()
}

/**
 * normalizeName with punctuation as single spaces: "AC/DC" → "ac dc". "&" and a lone
 * "+" read as "and", and symbols standing in for letters as those letters ("P!nk",
 * "Ke$ha"). A name made only of symbols ("!!!") is kept as it is.
 */
function words(value: string): string {
  const name = normalizeName(value)
  return (
    name
      // No look-behind here: older Safari can't even load a script that has one.
      .replace(/&/g, ' and ')
      .replace(/(\s)\+(?=\s)/g, '$1and')
      .replace(/(\p{L})!(?=\p{L})/gu, '$1i')
      .replace(/(\p{L})\$/gu, '$1s')
      .replace(/\$(?=\p{L})/gu, 's')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim() || name.replace(/\s+/g, ' ')
  )
}

export function toSearchResult(band: MapPoint): SearchResult {
  return {
    id: band.id,
    name: band.name,
    primary_genre: band.g,
    x: band.x,
    y: band.y,
    popularity: band.p,
  }
}

type Entry = {
  band: MapPoint
  /** Words of the name, space-separated ("the black keys"). */
  full: string
  /** Without a leading "the " ("black keys"). */
  bare: string
  /** Without spaces ("theblackkeys"), so "acdc" finds "AC/DC". */
  compact: string
  /** `full` without its "and"s, when it has any: "simon garfunkel" finds them too. */
  loose: string
  /** Set when this entry is another spelling of the artist's name. */
  alias?: string
  /** log10 of popularity, for ranking. */
  fame: number
}

export type SearchIndex = Entry[]

function toEntry(band: MapPoint, name: string, alias?: string): Entry {
  const full = words(name)
  const loose = full.includes(' and ') ? full.replaceAll(' and ', ' ') : ''
  return {
    band,
    alias,
    full,
    bare: full.startsWith('the ') ? full.slice(4) : full,
    compact: full.replace(/ /g, ''),
    loose,
    fame: Math.log10(Math.max(1, band.p)),
  }
}

export function buildSearchIndex(bands: readonly MapPoint[], aliases: Aliases = {}): SearchIndex {
  return bands.flatMap((band) => [
    toEntry(band, band.name),
    ...(aliases[band.id] ?? []).map((alias) => toEntry(band, alias, alias)),
  ])
}

// How well the name matches; lower is better. A more popular artist can still rank
// above a better match: each tier is worth FAME_PER_TIER orders of popularity.
const EXACT = 0
const PREFIX = 1
const WORD_PREFIX = 2
const CONTAINS = 3
const TYPO = 3.5
const FAME_PER_TIER = 1 / 1.2

function matchTier(entry: Entry, query: string, compactQuery: string): number {
  const { full, bare, compact, loose } = entry
  if (full === query || bare === query || compact === compactQuery) return EXACT
  if (full.startsWith(query) || bare.startsWith(query) || compact.startsWith(compactQuery)) return PREFIX
  if (full.includes(` ${query}`)) return WORD_PREFIX
  if (compactQuery.length >= 2 && compact.includes(compactQuery)) return CONTAINS
  if (loose === query) return EXACT
  if (loose.startsWith(query)) return PREFIX
  return -1
}

/**
 * Restricted Damerau–Levenshtein distance between `query` and the closest prefix
 * of `name` (so "metalica" is one edit from "metallica" while typing), or
 * Infinity if it is above `max`.
 */
export function prefixDistance(query: string, name: string, max: number): number {
  const n = query.length
  const m = Math.min(name.length, n + max)
  let before = new Array<number>(m + 1).fill(0)
  let previous = Array.from({ length: m + 1 }, (_, j) => j)
  let best = n <= max ? n : Infinity
  for (let i = 1; i <= n; i++) {
    const current = new Array<number>(m + 1)
    current[0] = i
    let rowMin = i
    for (let j = 1; j <= m; j++) {
      const cost = query[i - 1] === name[j - 1] ? 0 : 1
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost)
      if (i > 1 && j > 1 && query[i - 1] === name[j - 2] && query[i - 2] === name[j - 1]) {
        value = Math.min(value, before[j - 2] + 1)
      }
      current[j] = value
      if (value < rowMin) rowMin = value
    }
    if (rowMin > max) return Infinity
    before = previous
    previous = current
  }
  for (let j = Math.max(0, n - max); j <= m; j++) best = Math.min(best, previous[j])
  return best <= max ? best : Infinity
}

/** Most typos tolerated for a query of this length. */
function typoBudget(length: number): number {
  return length >= 7 ? 2 : length >= 4 ? 1 : 0
}

/**
 * Artists for a query, best first: exact names, then names starting with it, then a
 * later word starting with it, then names containing it, and, when those run short,
 * names a typo or two away. Popularity orders each group and can lift a much better
 * known artist over a slightly better match ("floyd" → Pink Floyd before Floyd Cramer).
 * Fast enough to run on every keystroke over the whole map (~155k artists).
 */
export function searchArtists(index: SearchIndex, rawQuery: string, limit: number): SearchResult[] {
  return createSearcher(index)(rawQuery, limit)
}

/**
 * searchArtists with memory: while the user keeps typing (each query extends the
 * last), only the previous query's candidates are searched again, so the list
 * narrows in a few milliseconds per keystroke instead of rescanning every artist.
 */
export function createSearcher(index: SearchIndex) {
  // Every direct match contains the compact query (with or without the name's "and"s),
  // so the entries containing the last compact query are a superset of any longer query's direct matches.
  let lastCompact = ''
  let lastCandidates: Entry[] = index
  return (rawQuery: string, limit: number): SearchResult[] => {
    const query = words(rawQuery)
    if (!query || limit <= 0) return []
    const bareQuery = query.startsWith('the ') && query.length > 4 ? query.slice(4) : query
    const compactQuery = bareQuery.replace(/ /g, '')
    if (!compactQuery) return []
    const pool = lastCompact && compactQuery.startsWith(lastCompact) ? lastCandidates : index
    const candidates = pool.filter(
      (entry) =>
        entry.compact.includes(compactQuery) ||
        (entry.loose !== '' && entry.loose.replaceAll(' ', '').includes(compactQuery)),
    )
    lastCompact = compactQuery
    lastCandidates = candidates
    return rank(index, candidates, bareQuery, compactQuery, limit)
  }
}

/** createSearcher that builds its index the first time it is used (or warmed up). */
export function lazySearcher(bands: readonly MapPoint[], aliases?: Aliases) {
  let search: ReturnType<typeof createSearcher> | null = null
  const warmUp = () => (search ??= createSearcher(buildSearchIndex(bands, aliases)))
  return { warmUp, search: (query: string, limit: number) => warmUp()(query, limit) }
}

/** Fewer direct matches than this and near-misses are added. */
const TYPO_TRIGGER = 3

const letterIndexes = new WeakMap<SearchIndex, Map<string, Array<{ entry: Entry; name: string }>>>()

/** Entries by the first letter of their name, with and without a leading "the". */
function byFirstLetter(index: SearchIndex) {
  let groups = letterIndexes.get(index)
  if (groups) return groups
  groups = new Map()
  const add = (entry: Entry, name: string) => {
    if (!name) return
    const group = groups!.get(name[0])
    if (group) group.push({ entry, name })
    else groups!.set(name[0], [{ entry, name }])
  }
  for (const entry of index) {
    add(entry, entry.compact)
    if (entry.bare !== entry.full) add(entry, entry.bare.replace(/ /g, ''))
  }
  letterIndexes.set(index, groups)
  return groups
}

function rank(
  index: SearchIndex,
  candidates: readonly Entry[],
  bareQuery: string,
  compactQuery: string,
  limit: number,
): SearchResult[] {

  const top: Array<{ entry: Entry; score: number }> = []
  const offer = (entry: Entry, tier: number) => {
    const score = tier * FAME_PER_TIER - entry.fame
    if (top.length === limit && score >= top[limit - 1].score) return
    // An artist is listed once, by whichever spelling matched best.
    const listed = top.findIndex((item) => item.entry.band === entry.band)
    if (listed >= 0) {
      if (top[listed].score <= score) return
      top.splice(listed, 1)
    }
    let at = top.length
    while (at > 0 && top[at - 1].score > score) at--
    top.splice(at, 0, { entry, score })
    if (top.length > limit) top.pop()
  }

  let strong = 0
  let strongestFame = -Infinity
  for (const entry of candidates) {
    const tier = matchTier(entry, bareQuery, compactQuery)
    if (tier < 0) continue
    if (tier <= WORD_PREFIX) {
      strong++
      strongestFame = Math.max(strongestFame, entry.fame)
    }
    offer(entry, tier)
  }

  // Near-misses when hardly any name or word starts with the query as typed (likely
  // a typo). If some do, a near-miss must be better known than all of them
  // ("metalic" still finds Metallica), so a good list is not padded with
  // unrelated names.
  const budget = typoBudget(compactQuery.length)
  if (strong < TYPO_TRIGGER && budget > 0) {
    const seen = new Set(top.map(({ entry }) => entry.band.id))
    // Typos rarely hit the first letter, so only names starting with it are tried.
    for (const { entry, name } of byFirstLetter(index).get(compactQuery[0]) ?? []) {
      if (seen.has(entry.band.id) || entry.fame <= strongestFame) continue
      const distance = prefixDistance(compactQuery, name, budget)
      if (distance <= budget) {
        seen.add(entry.band.id)
        offer(entry, TYPO + distance - 1)
      }
    }
  }
  return top.map(({ entry }) =>
    entry.alias ? { ...toSearchResult(entry.band), alias: entry.alias } : toSearchResult(entry.band),
  )
}

/**
 * The part of `name` that `query` matched, as [start, end) in `name`, for
 * highlighting; null when the match was a typo or across punctuation.
 */
export function matchRange(name: string, rawQuery: string): [number, number] | null {
  const query = words(rawQuery)
  if (!query) return null
  // Normalise character by character, remembering where each came from.
  let folded = ''
  const origin: number[] = []
  for (let i = 0; i < name.length; ) {
    const point = name.codePointAt(i) ?? 0
    const char = String.fromCodePoint(point)
    const part = words(char) || (/\s/.test(char) ? ' ' : char.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ' '))
    for (const c of part) {
      folded += c
      origin.push(i)
    }
    i += char.length
  }
  const candidates = [query, query.startsWith('the ') ? query.slice(4) : null].filter(Boolean) as string[]
  for (const needle of candidates) {
    let at = folded.startsWith(needle) ? 0 : folded.indexOf(` ${needle}`)
    if (at > 0) at += 1
    if (at < 0) at = folded.indexOf(needle)
    if (at < 0) continue
    const end = at + needle.length - 1
    const last = origin[end]
    return [origin[at], last + String.fromCodePoint(name.codePointAt(last) ?? 0).length]
  }
  return null
}
