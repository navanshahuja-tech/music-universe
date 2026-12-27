/**
 * GET /artist/<slug> — the app, opened on one artist, with that artist's own title,
 * description, canonical address, structured data and readable text for search engines.
 *
 * The slug list (public/artist_slugs.json) comes from pipeline/build_artist_pages.py.
 * Each page is built from the artist's row in Supabase (read with the public,
 * publishable key the site already ships), the similar artists' rows and the start of the
 * Wikipedia article, and cached at the edge for a day.
 */
import { notFoundPage, renderArtistPage, secondCircle, toSimilar, type ArtistRow } from '../_lib/artistPage'
import { queryBands, type BandsEnv } from '../_lib/bands'
import { fetchBio } from '../_lib/wikipedia'

type Env = BandsEnv & {
  ASSETS: { fetch: (request: Request | string) => Promise<Response> }
}

const CACHE_SECONDS = 24 * 60 * 60
/** A page that had to do without its Wikipedia text is made again sooner. */
const PARTIAL_CACHE_SECONDS = 60 * 60
const FIELDS = 'id,name,type,country,begin_year,end_year,ended,primary_genre,wiki_title,tags,city,similar_ids'

type Row = ArtistRow & { similar_ids: string[] | null }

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
  const cacheKey = new Request(`${url.origin}/artist/${encodeURIComponent(slug)}?build=${buildId(index)}`)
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
    const [artist] = await queryBands<Row[]>(
      env,
      `select=${FIELDS}&id=eq.${encodeURIComponent(id)}`,
    )
    if (!artist) return html(notFoundPage(index), 404, 'public, max-age=300')
    const similarIds = (artist.similar_ids ?? []).slice(0, 10)
    const byIds = <T>(fields: string, ids: string[]) =>
      ids.length ? queryBands<T[]>(env, `select=${fields}&id=in.(${ids.map(encodeURIComponent).join(',')})`) : Promise.resolve([])
    const [rows, bio] = await Promise.all([
      byIds<Row>(FIELDS, similarIds),
      (artist.wiki_title ? fetchBio(artist.wiki_title) : Promise.resolve(null)).catch(() => {
        complete = false
        return null
      }),
    ])
    const slugOf = (similarId: string) => slugs.byId.get(similarId) ?? null
    const known = new Map(rows.map((row) => [row.id, row]))
    // The database answers in its own order; keep the most similar first.
    const ordered = similarIds.flatMap((similarId) => known.get(similarId) ?? [])
    const moreIds = secondCircle(artist.id, ordered, (similarId) => slugOf(similarId) !== null)
    const moreNames = new Map(
      (await byIds<{ id: string; name: string }>('id,name', moreIds).catch(() => [])).map((row) => [row.id, row.name]),
    )
    body = renderArtistPage(
      index,
      artist,
      slug,
      ordered.map((row) => toSimilar(artist, row, slugOf(row.id))),
      {
        bio,
        more: moreIds.flatMap((moreId) => {
          const name = moreNames.get(moreId)
          return name ? { name, slug: slugOf(moreId) } : []
        }),
      },
    )
  } catch {
    return unavailable()
  }

  const response = html(body, 200, `public, max-age=300, s-maxage=${complete ? CACHE_SECONDS : PARTIAL_CACHE_SECONDS}`)
  if (cache) waitUntil(cache.put(cacheKey, response.clone()))
  return response
}
