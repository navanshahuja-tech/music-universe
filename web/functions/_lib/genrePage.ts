/**
 * The genre pages: /genres (all of them) and /genre/<slug>. Plain pages without the app,
 * the same for visitors and search engines, that link to the artists and to the globe.
 * Their data, public/genres.json, comes from pipeline/build_genre_pages.py.
 */
import { artistPath, countryName, escapeHtml, fromCountry, fullName, SITE } from './artistPage'

export type GenreArtist = {
  /** Name, page address and English spelling. */
  n: string
  s: string
  e?: string
  /** 'g' group or 'p' person; country code; year formed or born. */
  t?: string
  c?: string
  b?: number
}

export type Genre = {
  name: string
  slug: string
  /** The name as written inside a sentence. */
  label: string
  family: string
  total: number
  countries: [string, number][]
  top: GenreArtist[]
  newer: GenreArtist[]
  places: { c: string; artists: GenreArtist[] }[]
  related: string[]
  /** Wikipedia title, when it isn't simply the name. */
  wiki?: string
  updated: string
}

export type Intro = { text: string; url: string } | null

export const genrePath = (slug: string) => `/genre/${encodeURIComponent(slug)}`

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const number = (value: number) => value.toLocaleString('en-US')
const nameOf = ({ n, e }: GenreArtist) => fullName({ name: n, english: e })

/** "A, B and C" */
const listOf = (items: string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`

/** "Sweden, formed in 1990" */
function detail({ t, c, b }: GenreArtist): string {
  const year = b ? `${t === 'p' ? 'born' : 'formed in'} ${b}` : ''
  return [countryName(c ?? null) ?? '', year].filter(Boolean).join(', ')
}

const STYLE = `
      :root { color-scheme: dark; }
      body { margin: 0; background: #080c11; color: #c3d0d6; font: 15px/1.65 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
      main { max-width: 960px; margin: 0 auto; padding: 32px 24px 72px; }
      a { color: #a4f5d9; text-decoration: none; }
      a:hover { text-decoration: underline; }
      nav { font-size: 13px; color: #74858b; }
      h1 { margin: 28px 0 12px; color: #eef5f7; font-size: 32px; line-height: 1.2; }
      h2 { margin: 40px 0 12px; color: #eef5f7; font-size: 19px; }
      p { max-width: 680px; }
      .licence { white-space: nowrap; }
      .button { display: inline-block; margin: 8px 0; padding: 10px 18px; border-radius: 999px; background: #a4f5d9; color: #08110e; font-weight: 600; }
      .artists { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 4px 24px; margin: 0; padding: 0; list-style-position: inside; }
      .artists li { padding: 6px 0; border-bottom: 1px solid #17212a; color: #74858b; }
      .artists small { display: block; color: #8b9aa1; font-size: 13px; }
      .genres { display: flex; flex-wrap: wrap; gap: 8px; margin: 0; padding: 0; list-style: none; }
      .genres a { display: block; padding: 6px 14px; border: 1px solid #24323c; border-radius: 999px; }`

type Page = { title: string; description: string; path: string; data: unknown[]; body: string }

function layout({ title, description, path, data, body }: Page): string {
  const url = `${SITE}${path}`
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': data }).replace(/</g, '\\u003c')
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <link rel="canonical" href="${url}" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:image" content="${SITE}/og-image.jpg" />
    <meta name="twitter:card" content="summary_large_image" />
    <script type="application/ld+json">${json}</script>
    <style>${STYLE}
    </style>
  </head>
  <body>
    <main>${body}
    </main>
  </body>
</html>
`
}

const breadcrumbs = (...steps: [string, string][]) => ({
  '@type': 'BreadcrumbList',
  itemListElement: steps.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${SITE}${path}` })),
})

const artistItem = (artist: GenreArtist) => {
  const about = detail(artist)
  return `<li><a href="${artistPath(artist.s)}">${escapeHtml(nameOf(artist))}</a>${about ? `<small>${escapeHtml(about)}</small>` : ''}</li>`
}

const section = (title: string, content: string) => `
      <h2>${escapeHtml(title)}</h2>
      ${content}`

const artistList = (artists: GenreArtist[], tag = 'ul') => `<${tag} class="artists">${artists.map(artistItem).join('')}</${tag}>`

const genreList = (genres: Genre[]) =>
  `<ul class="genres">${genres.map((g) => `<li><a href="${genrePath(g.slug)}">${escapeHtml(capitalise(g.label))}</a></li>`).join('')}</ul>`

export function renderGenrePage(genre: Genre, all: Genre[], intro: Intro): string {
  const { label } = genre
  const best = genre.top.slice(0, 3).map(nameOf)
  const title = `${capitalise(label)} artists: ${genre.top.length} of the best known`
  const countries = genre.countries
    .slice(0, 3)
    .map(([code, count]) => `${fromCountry(code)} (${number(count)})`)
  const facts =
    `${listOf(best)} are among the best known of the ${number(genre.total)} ${label} artists on My Music Universe, ` +
    `an interactive globe of music.` + (countries.length ? ` The largest numbers come from ${listOf(countries)}.` : '')
  const byName = new Map(all.map((g) => [g.name, g]))
  const related = genre.related.flatMap((name) => byName.get(name) ?? [])
  const parts = [
    `
      <nav><a href="/">My Music Universe</a> › <a href="/genres">Genres</a> › ${escapeHtml(capitalise(label))}</nav>
      <h1>${escapeHtml(capitalise(label))} artists</h1>`,
  ]
  parts.push(
    `
      <p>${escapeHtml(facts)}</p>
      <a class="button" href="/?genre=${encodeURIComponent(genre.name)}">See ${escapeHtml(label)} on the globe</a>`,
    section(`The best-known ${label} artists`, artistList(genre.top, 'ol')),
  )
  if (genre.newer.length >= 3) parts.push(section(`Newer ${label} artists`, artistList(genre.newer)))
  for (const place of genre.places) {
    parts.push(section(`More ${label} artists from ${fromCountry(place.c)}`, artistList(place.artists)))
  }
  if (related.length) {
    parts.push(section(`Genres that sound close to ${label}`, genreList(related)))
  }
  // Below the artists: they are what people come for.
  if (intro) {
    parts.push(
      section(
        `About ${label}`,
        `<p>${escapeHtml(intro.text)} <a href="${escapeHtml(intro.url)}" rel="noopener">Wikipedia</a> <span class="licence">(CC BY-SA)</span></p>`,
      ),
    )
  }
  parts.push(`
      <p><a href="/genres">All genres</a></p>`)
  return layout({
    title: `${title} | My Music Universe`,
    description: `${capitalise(label)} artists to explore: ${genre.top.slice(0, 6).map(nameOf).join(', ')} and more. Find similar artists on an interactive globe, hear previews and see setlists.`,
    path: genrePath(genre.slug),
    data: [
      breadcrumbs(['My Music Universe', '/'], ['Genres', '/genres'], [capitalise(label), genrePath(genre.slug)]),
      {
        '@type': 'ItemList',
        name: `${capitalise(label)} artists`,
        numberOfItems: genre.top.length,
        itemListElement: genre.top.map((artist, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: artist.n,
          url: `${SITE}${artistPath(artist.s)}`,
        })),
      },
    ],
    body: parts.join(''),
  })
}

const FAMILIES: Record<string, string> = {
  rock: 'Rock', pop: 'Pop', metal: 'Metal', punk: 'Punk and hardcore', electronic: 'Electronic and dance',
  hiphop: 'Hip hop', rnb: 'R&B, soul and funk', jazz: 'Jazz', blues: 'Blues', folk: 'Folk and country',
  classical: 'Classical', ambient: 'Ambient and experimental', latin: 'Latin', reggae: 'Reggae and ska',
  soundtrack: 'Soundtracks', world: 'World',
}

export function renderGenresPage(all: Genre[]): string {
  const groups = Object.entries(FAMILIES)
    .map(([family, title]) => ({ title, genres: all.filter((g) => g.family === family) }))
    .filter((group) => group.genres.length)
  return layout({
    title: 'Music genres and their best-known artists | My Music Universe',
    description: `Browse ${all.length} music genres, from ${listOf(all.slice(0, 3).map((g) => g.label))} to ${all[all.length - 1]?.label}, and the artists who define them.`,
    path: '/genres',
    data: [breadcrumbs(['My Music Universe', '/'], ['Genres', '/genres'])],
    body: `
      <nav><a href="/">My Music Universe</a> › Genres</nav>
      <h1>Music genres</h1>
      <p>Pick a genre to see its best-known artists, newer names, and the genres that sound close to it. Every artist links to their own page, with similar artists, previews and setlists.</p>
      <a class="button" href="/">Explore the whole globe</a>${groups.map((g) => section(g.title, genreList(g.genres))).join('')}`,
  })
}

export const genreNotFoundPage = (): string =>
  layout({
    title: 'Genre not found | My Music Universe',
    description: 'There is no page for this genre.',
    path: '/genres',
    data: [],
    body: `
      <h1>There's no page for this genre</h1>
      <p><a href="/genres">See all genres</a> or <a href="/">explore the globe</a>.</p>`,
  }).replace('<head>', '<head>\n    <meta name="robots" content="noindex" />')
