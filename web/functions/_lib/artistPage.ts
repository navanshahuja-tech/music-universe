/**
 * Builds the search-friendly HTML for /artist/<slug>: the app's index.html with the
 * artist's own title, description, canonical address, structured data and readable text.
 * Pure functions, so they can be unit tested without the Pages runtime.
 */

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
  wiki_title: string | null
}

export type Similar = { name: string; slug: string | null }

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

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** "Progressive metal band from Sweden, formed in 1990." */
export function summaryLine(artist: ArtistRow): string {
  const genre = artist.primary_genre ? capitalise(artist.primary_genre) : null
  const kind = artist.type === 'Person' ? 'artist' : artist.type === 'Group' ? 'band' : 'act'
  const country = countryName(artist.country)
  let line = genre ? `${genre} ${kind}` : capitalise(kind)
  if (country) line += ` from ${country}`
  if (artist.begin_year) {
    // For a person the years are birth and death, not when they were active.
    const person = artist.type === 'Person'
    const years = `${artist.begin_year}–${artist.end_year}`
    if (artist.ended && artist.end_year) line += person ? ` (${years})` : `, ${years}`
    else line += `, ${person ? 'born' : 'formed in'} ${artist.begin_year}`
  }
  return `${line}.`
}

export function pageTitle(artist: ArtistRow): string {
  return `${artist.name}: similar artists, songs & setlists | My Music Universe`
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
  if (artist.primary_genre) data.genre = artist.primary_genre
  const country = countryName(artist.country)
  if (country) {
    data[artist.type === 'Person' ? 'nationality' : 'foundingLocation'] = { '@type': 'Country', name: country }
  }
  if (artist.type !== 'Person' && artist.begin_year) data.foundingDate = String(artist.begin_year)
  if (artist.type === 'Person') data.jobTitle = 'Musician'
  return data
}

/** The readable block inside #root; React replaces it when the app starts. */
export function readableBody(artist: ArtistRow, similar: Similar[]): string {
  const items = similar
    .map((s) =>
      s.slug
        ? `<li><a href="${artistPath(s.slug)}" style="color: #a4f5d9">${escapeHtml(s.name)}</a></li>`
        : `<li>${escapeHtml(s.name)}</li>`,
    )
    .join('')
  const list = items ? `<h2 style="color: #dce8ed; font-size: 16px">Artists similar to ${escapeHtml(artist.name)}</h2><ul>${items}</ul>` : ''
  return (
    `<main style="max-width: 640px; margin: 20vh auto; padding: 0 24px; color: #9aa7b0; font: 15px/1.6 system-ui, sans-serif">` +
    `<h1 style="color: #dce8ed; font-size: 22px">${escapeHtml(artist.name)}</h1>` +
    `<p>${escapeHtml(summaryLine(artist))}</p>` +
    `<p>Find ${escapeHtml(artist.name)} on My Music Universe, an interactive globe of about 155,000 artists placed by how they sound. ` +
    `Discover similar artists around them, hear previews of their top songs, and see recent concerts and setlists.</p>` +
    list +
    `<p><a href="/" style="color: #a4f5d9">Explore the whole map of music</a></p>` +
    `</main>`
  )
}

const replaceOnce = (html: string, pattern: RegExp, replacement: string) => html.replace(pattern, () => replacement)

/** Puts the artist's details into the app's index.html. */
export function renderArtistPage(indexHtml: string, artist: ArtistRow, slug: string, similar: Similar[]): string {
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
  html = replaceOnce(html, /<div id="root">[\s\S]*?<\/main>\s*<\/div>/, `<div id="root">${readableBody(artist, similar)}</div>`)
  return html
}

/** The app's index.html for an unknown artist address: kept out of search results. */
export function notFoundPage(indexHtml: string): string {
  return indexHtml.replace('<head>', '<head>\n    <meta name="robots" content="noindex" />')
}
