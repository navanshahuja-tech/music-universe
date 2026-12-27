/**
 * Builds the search-friendly HTML for /artist/<slug>: the app's index.html with the
 * artist's own title, description, canonical address, structured data and readable text.
 * Pure functions, so they can be unit tested without the Pages runtime.
 */

import { soundTags } from '../../src/lib/musicDna'

export const SITE = 'https://www.mymusicuniverse.com'

export type ArtistRow = {
  id: string
  name: string
  type: string | null
  country: string | null
  begin_year: number | null
  end_year: number | null
  ended: boolean | null
  primary_genre: string | null
  wiki_title?: string | null
  tags: string[] | null
  /** Only sent for the page's own artist. */
  city?: string | null
  /** English spelling of a name in another script (map_aliases.json). */
  english?: string
}

/** "久石譲 (Joe Hisaishi)": people search for either. */
export const fullName = ({ name, english }: { name: string; english?: string }) =>
  english ? `${name} (${english})` : name

/** A similar artist: `line` describes them, `shared` lists the sounds in common. */
export type Similar = { name: string; slug: string | null; line?: string; shared?: string[] }

/** What the page shows besides the artist's own row. */
export type Extras = {
  /** The start of the artist's Wikipedia article. */
  bio?: { text: string; url: string } | null
  /** Artists similar to the similar ones, all with a page of their own. */
  more?: Similar[]
  /** The genres that have a page: name to slug. */
  genreSlugs?: ReadonlyMap<string, string>
}

const MAX_SOUNDS = 8
const MAX_SHARED = 3

/** The artist's sounds, strongest first. */
export const sounds = (artist: Pick<ArtistRow, 'name' | 'tags'>) => soundTags(artist.tags ?? [], artist.name)

/** A similar artist's entry, from their row. */
export function toSimilar(artist: ArtistRow, other: ArtistRow, slug: string | null): Similar {
  const theirs = new Set(sounds(other).map((tag) => tag.toLowerCase()))
  const shared = sounds(artist).filter((tag) => theirs.has(tag.toLowerCase()))
  return { name: fullName(other), slug, line: summaryLine(other), shared: shared.slice(0, MAX_SHARED) }
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c])

export const artistPath = (slug: string) => `/artist/${encodeURIComponent(slug)}`

/** "SE" -> "Sweden"; unknown codes are returned as they are. */
export function countryName(code: string | null): string | null {
  if (!code) return null
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()) ?? code
  } catch {
    return code
  }
}

/** Countries that take "the" inside a sentence. */
const WITH_THE = new Set(['US', 'GB', 'NL', 'PH', 'AE', 'DO', 'BS', 'GM', 'MV', 'CF', 'CD', 'XU'])

/** "Sweden", "the United States": for after "from". */
export function fromCountry(code: string | null): string | null {
  const name = countryName(code)
  return name && code && WITH_THE.has(code.toUpperCase()) ? `the ${name}` : name
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** "Progressive metal band from Sweden, formed in 1990." */
export function summaryLine(artist: ArtistRow): string {
  const genre = artist.primary_genre ? capitalise(artist.primary_genre) : null
  const kind = artist.type === 'Person' ? 'artist' : artist.type === 'Group' ? 'band' : 'act'
  const country = fromCountry(artist.country)
  let line = genre ? `${genre} ${kind}` : capitalise(kind)
  if (country) line += ` from ${country}`
  if (artist.begin_year) {
    // For a person the years are birth and death, not when they were active.
    const person = artist.type === 'Person'
    const years = artist.begin_year === artist.end_year ? `${artist.begin_year}` : `${artist.begin_year}–${artist.end_year}`
    if (artist.ended && artist.end_year) line += person ? ` (${years})` : `, ${years}`
    else line += `, ${person ? 'born' : 'formed in'} ${artist.begin_year}`
  }
  return `${line}.`
}

export function pageTitle(artist: ArtistRow): string {
  return `${fullName(artist)}: similar artists, songs & setlists | My Music Universe`
}

export function pageDescription(artist: ArtistRow, similar: Similar[]): string {
  const names = similar.slice(0, 5).map((s) => s.name)
  const like = names.length ? ` Artists like ${artist.name}: ${names.join(', ')}.` : ''
  const text = `${summaryLine(artist)}${like} Explore them on an interactive globe of music, hear previews and see setlists.`
  return text.length > 300 ? `${text.slice(0, 297)}…` : text
}

export function structuredData(artist: ArtistRow, slug: string): Record<string, unknown> {
  const sameAs = [`https://musicbrainz.org/artist/${artist.id}`]
  if (artist.wiki_title) {
    sameAs.unshift(`https://en.wikipedia.org/wiki/${encodeURIComponent(artist.wiki_title.replace(/ /g, '_'))}`)
  }
  const data: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': artist.type === 'Person' ? 'Person' : 'MusicGroup',
    name: artist.name,
    url: `${SITE}${artistPath(slug)}`,
    sameAs,
  }
  if (artist.english) data.alternateName = artist.english
  const genres = sounds(artist).slice(0, 5)
  if (genres.length) data.genre = genres
  else if (artist.primary_genre) data.genre = artist.primary_genre
  const country = countryName(artist.country)
  if (country) {
    data[artist.type === 'Person' ? 'nationality' : 'foundingLocation'] = { '@type': 'Country', name: country }
  }
  if (artist.type !== 'Person' && artist.begin_year) data.foundingDate = String(artist.begin_year)
  if (artist.type === 'Person') data.jobTitle = 'Musician'
  return data
}

const heading = (text: string) => `<h2 style="color: #dce8ed; font-size: 16px">${escapeHtml(text)}</h2>`

const nameLink = ({ name, slug }: Similar) =>
  slug ? `<a href="${artistPath(slug)}" style="color: #a4f5d9">${escapeHtml(name)}</a>` : escapeHtml(name)

/** The readable block inside #root; React replaces it when the app starts. */
export function readableBody(artist: ArtistRow, similar: Similar[], { bio, more = [], genreSlugs }: Extras = {}): string {
  const shown = fullName(artist)
  const name = escapeHtml(shown)
  const parts = [`<h1 style="color: #dce8ed; font-size: 22px">${name}</h1>`, `<p>${escapeHtml(summaryLine(artist))}</p>`]
  if (bio) {
    parts.push(
      `<p>${escapeHtml(bio.text)} <a href="${escapeHtml(bio.url)}" rel="noopener" style="color: #a4f5d9">Wikipedia</a> (CC BY-SA)</p>`,
    )
  }
  const soundLink = (tag: string) => {
    const slug = genreSlugs?.get(tag.toLowerCase())
    return slug ? `<a href="/genre/${encodeURIComponent(slug)}" style="color: #a4f5d9">${escapeHtml(tag)}</a>` : escapeHtml(tag)
  }
  const tags = sounds(artist).slice(0, MAX_SOUNDS)
  if (tags.length) parts.push(heading(`What ${shown} sounds like`), `<p>${tags.map(soundLink).join(', ')}</p>`)
  if (artist.city) parts.push(heading('Home city'), `<p>${escapeHtml(artist.city)}</p>`)
  if (similar.length) {
    const items = similar.map((entry) => {
      const shared = entry.shared?.length ? ` In common with ${shown}: ${entry.shared.join(', ')}.` : ''
      const detail = entry.line ? `: ${escapeHtml(entry.line + shared)}` : ''
      return `<li>${nameLink(entry)}${detail}</li>`
    })
    parts.push(heading(`Artists like ${shown}`), `<ul>${items.join('')}</ul>`)
  }
  if (more.length) {
    parts.push(heading(`More to explore from ${shown}`), `<p>${more.map(nameLink).join(', ')}</p>`)
  }
  parts.push(
    `<p>See ${name} on My Music Universe, an interactive globe of about 155,000 artists placed by how they sound. ` +
      `Hear previews of their top songs, and see recent concerts and setlists.</p>`,
    `<p><a href="/" style="color: #a4f5d9">Explore the whole map of music</a> or <a href="/genres" style="color: #a4f5d9">browse by genre</a></p>`,
  )
  return (
    `<main style="max-width: 640px; margin: 20vh auto; padding: 0 24px; color: #9aa7b0; font: 15px/1.6 system-ui, sans-serif">` +
    `${parts.join('')}</main>`
  )
}

const replaceOnce = (html: string, pattern: RegExp, replacement: string) => html.replace(pattern, () => replacement)

/** Puts the artist's details into the app's index.html. */
export function renderArtistPage(
  indexHtml: string,
  artist: ArtistRow,
  slug: string,
  similar: Similar[],
  extras: Extras = {},
): string {
  const url = `${SITE}${artistPath(slug)}`
  const title = escapeHtml(pageTitle(artist))
  const description = escapeHtml(pageDescription(artist, similar))
  const json = JSON.stringify(structuredData(artist, slug)).replace(/</g, '\\u003c')
  let html = indexHtml
  html = replaceOnce(html, /<title>[\s\S]*?<\/title>/, `<title>${title}</title>`)
  html = replaceOnce(html, /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/, `<meta name="description" content="${description}" />`)
  html = replaceOnce(html, /<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${url}" />`)
  html = replaceOnce(html, /<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${url}" />`)
  html = replaceOnce(html, /<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${title}" />`)
  html = replaceOnce(html, /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${description}" />`)
  html = replaceOnce(html, /<script type="application\/ld\+json">[\s\S]*?<\/script>/, `<script type="application/ld+json">${json}</script>`)
  html = replaceOnce(html, /<div id="root">[\s\S]*?<\/main>\s*<\/div>/, `<div id="root">${readableBody(artist, similar, extras)}</div>`)
  return html
}

/** The app's index.html for an unknown artist address: kept out of search results. */
export function notFoundPage(indexHtml: string): string {
  return indexHtml.replace('<head>', '<head>\n    <meta name="robots" content="noindex" />')
}
