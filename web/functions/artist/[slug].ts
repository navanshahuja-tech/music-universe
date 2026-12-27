/**
 * GET /artist/<slug> — the app, opened on one artist, with that artist's own title,
 * description, canonical address, structured data and readable text for search engines.
 *
 * The slug list (public/artist_slugs.json) comes from pipeline/build_artist_pages.py.
 * Each page is built from the artist's row in Supabase (read with the public,
 * publishable key the site already ships), the similar artists' rows and the start of the
 * Wikipedia article, and cached at the edge for a day.
 */
import { fullName, notFoundPage, renderArtistPage, toSimilar } from '../_lib/artistPage'
import { queryArtistPage, type BandsEnv } from '../_lib/bands'
import { fetchBio } from '../_lib/wikipedia'

type Env = BandsEnv & {
  ASSETS: { fetch: (request: Request | string) => Promise<Response> }
}

const CACHE_SECONDS = 24 * 60 * 60
/** A page that had to do without its Wikipedia text is made again sooner. */
const PARTIAL_CACHE_SECONDS = 60 * 60
/** Raise it when the page's own content changes, so cached copies are made again. */
const PAGE_VERSION = 2
/** Further artists linked at the end of the page. */
const MORE = 12

type Slugs = { byslug: Map<string, string>; byId: Map<string, string> }
let slugsPromise: Promise<Slugs> | null = null

function loadSlugs(env: Env, origin: string): Promise<Slugs> {
  slugsPromise ??= env.ASSETS.fetch(`${origin}/artist_slugs.json`)
    .then((response) => {
      if (!response.ok) throw new Error(`artist_slugs.json: ${response.status}`)
      return response.json() as Promise<Record<string, string>>
    })
    .then((data) => {
      const byslug = new Map(Object.entries(data))
      const byId = new Map([...byslug].map(([slug, id]) => [id, slug]))
      return { byslug, byId }
    })
    .catch((error: unknown) => {
      slugsPromise = null
      throw error
    })
  return slugsPromise
}

type Aliases = Record<string, string[]>
let aliasesPromise: Promise<Aliases> | null = null

/** English spellings by artist id. The page works without them, so this never fails. */
function loadAliases(env: Env, origin: string): Promise<Aliases> {
  aliasesPromise ??= env.ASSETS.fetch(`${origin}/map_aliases.json`)
    .then((response) => response.json() as Promise<Aliases>)
    .catch(() => {
      aliasesPromise = null
      return {}
    })
  return aliasesPromise
}

const html = (body: string, status: number, cache: string) =>
  new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': cache,
      // public/_headers doesn't apply to pages made here.
      'content-security-policy': "frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      ...(status === 503 ? { 'retry-after': '300' } : {}),
    },
  })

/** The app's script name, which changes with every build. */
const buildId = (index: string) => /\/assets\/index-([\w-]+)\.js/.exec(index)?.[1] ?? 'dev'

export const onRequestGet = async ({
  request,
  env,
  params,
  waitUntil,
}: {
  request: Request
  env: Env
  params: { slug: string | string[] }
  waitUntil: (promise: Promise<unknown>) => void
}): Promise<Response> => {
  const url = new URL(request.url)
  const raw = Array.isArray(params.slug) ? params.slug.join('/') : params.slug
  let slug: string
  try {
    slug = decodeURIComponent(raw).normalize('NFC')
  } catch {
    slug = raw
  }

  const index = await (await env.ASSETS.fetch(`${url.origin}/`)).text()
  // One cached copy per artist and build, whatever query string was added (share links,
  // tracking). A copy from before a deploy would ask for scripts that no longer exist.
  const cacheKey = new Request(`${url.origin}/artist/${encodeURIComponent(slug)}?build=${buildId(index)}&page=${PAGE_VERSION}`)
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default
  const cached = await cache?.match(cacheKey)
  if (cached) return cached

  // When something this page needs is down, the app still opens on the artist, but 503
  // tells search engines to come back rather than index the home page's details here.
  const unavailable = () => html(index, 503, 'no-store')
  let slugs: Slugs
  try {
    slugs = await loadSlugs(env, url.origin)
  } catch {
    return unavailable()
  }
  const id = slugs.byslug.get(slug) ?? slugs.byslug.get(slug.toLowerCase())
  if (!id) return html(notFoundPage(index), 404, 'public, max-age=300')

  // An address typed with different capitals points to the one canonical address.
  if (slugs.byslug.get(slug) === undefined) {
    const target = `/artist/${encodeURIComponent(slugs.byId.get(id)!)}${url.search}`
    return Response.redirect(`${url.origin}${target}`, 301)
  }

  let body: string
  let complete = true
  try {
    const [data, aliases] = await Promise.all([queryArtistPage(env, id), loadAliases(env, url.origin)])
    if (!data) return html(notFoundPage(index), 404, 'public, max-age=300')
    const withEnglish = <T extends { id: string }>(row: T) => ({ ...row, english: aliases[row.id]?.[0] })
    const slugOf = (artistId: string) => slugs.byId.get(artistId) ?? null
    const artist = withEnglish(data.artist)
    const bio = artist.wiki_title
      ? await fetchBio(artist.wiki_title).catch(() => {
          complete = false
          return null
        })
      : null
    body = renderArtistPage(
      index,
      artist,
      slug,
      data.similar.map((row) => toSimilar(artist, withEnglish(row), slugOf(row.id))),
      {
        bio,
        more: data.more
          .filter((row) => slugOf(row.id))
          .slice(0, MORE)
          .map((row) => ({ name: fullName(withEnglish(row)), slug: slugOf(row.id) })),
      },
    )
  } catch {
    return unavailable()
  }

  const response = html(body, 200, `public, max-age=300, s-maxage=${complete ? CACHE_SECONDS : PARTIAL_CACHE_SECONDS}`)
  if (cache) waitUntil(cache.put(cacheKey, response.clone()))
  return response
}
