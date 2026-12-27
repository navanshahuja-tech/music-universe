import { countryName } from '../places'

/** Words that end in a full stop without ending the sentence. */
const ABBREVIATIONS = new Set(
  [
    'st', 'jr', 'sr', 'mr', 'mrs', 'ms', 'dr', 'mt', 'ft', 'vs', 'inc', 'ltd', 'co', 'corp',
    'no', 'nos', 'vol', 'feat', 'c', 'ca', 'approx', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul',
    'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'prof', 'rev', 'gen', 'col', 'lt', 'sgt', 'bros',
    'op', 'al', 'etc',
  ],
)

/** Punctuation that may end a sentence, then optional closing quotes/brackets, then a space. */
const BOUNDARY = /[.!?]["'”’)\]]*\s+/g

function isSentenceEnd(text: string, punctuationIndex: number, nextIndex: number): boolean {
  if (text[punctuationIndex] !== '.') return /[A-Z0-9"“'‘(¿¡À-ÖØ-Þ]/.test(text[nextIndex] ?? '')
  // The next sentence starts with a capital letter, digit or opening quote.
  if (!/[A-Z0-9"“'‘(À-ÖØ-Þ]/.test(text[nextIndex] ?? '')) return false
  const before = text.slice(0, punctuationIndex)
  const word = /([\p{L}.]+)$/u.exec(before)?.[1] ?? ''
  if (!word) return true
  // Single initials ("J. R. R. Tolkien", "A. R. Rahman").
  if (/^\p{Lu}$/u.test(word)) return false
  // Dotted acronyms ("R.E.M.", "U.S.").
  if (word.includes('.')) return false
  return !ABBREVIATIONS.has(word.toLowerCase())
}

/** The first `count` sentences of `text`, capped at `maxLength` characters with "…". */
export function firstSentences(text: string, count = 2, maxLength = 320): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  let end = clean.length
  let found = 0
  BOUNDARY.lastIndex = 0
  for (let match = BOUNDARY.exec(clean); match; match = BOUNDARY.exec(clean)) {
    const nextIndex = match.index + match[0].length
    if (!isSentenceEnd(clean, match.index, nextIndex)) continue
    found += 1
    if (found === count) {
      end = nextIndex
      break
    }
  }
  const result = clean.slice(0, end).trim()
  if (result.length <= maxLength) return result
  const cut = result.slice(0, maxLength - 1)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:–-]+$/, '')}…`
}

type FallbackMeta = {
  type: string
  country: string
  begin_year: number | null
  end_year: number | null
  ended: boolean
  primary_genre: string
}

const TYPE_NOUN: Record<string, string> = {
  Group: 'group',
  Person: 'artist',
  Orchestra: 'orchestra',
  Choir: 'choir',
  Character: 'character',
}

function capitalise(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text
}

function nationality(code: string): string {
  if (!code || code === 'XW' || code === 'XE' || code === 'XU') return ''
  return countryName(code)
}

/** A one-line description built from MusicBrainz data, for artists without a Wikipedia bio. */
export function fallbackLine(meta: FallbackMeta, similarNames: readonly string[]): string {
  const noun = TYPE_NOUN[meta.type] ?? 'artist'
  const place = nationality(meta.country)
  let first = place ? `${capitalise(noun)} from ${place}` : capitalise(noun)
  if (meta.type === 'Person') {
    // For a person the years are birth and death, not when they were active.
    if (meta.begin_year && meta.end_year) first += ` (${meta.begin_year}–${meta.end_year})`
    else if (meta.begin_year) first += `, born ${meta.begin_year}`
  } else if (meta.begin_year) {
    const end = meta.end_year ?? (meta.ended ? null : 'present')
    first += end ? `, active ${meta.begin_year}–${end}` : `, from ${meta.begin_year}`
  }
  const genre = meta.primary_genre ? capitalise(meta.primary_genre) : ''
  const names = similarNames.slice(0, 2)
  let second = ''
  if (genre && names.length) second = `Plays ${genre.toLowerCase()}, alongside ${names.join(' and ')}.`
  else if (genre) second = `Plays ${genre.toLowerCase()}.`
  else if (names.length) second = `Sounds close to ${names.join(' and ')}.`
  return `${first}.${second ? ` ${second}` : ''}`
}
