/**
 * GET /artist/<slug> — the app, opened on one artist, with that artist's own title,
 * description, canonical address, structured data and readable text for search engines.
 *
 * The slug list (public/artist_slugs.json) comes from pipeline/build_artist_pages.py.
 * Each page is built from the artist's row in Supabase (read with the public,
 * publishable key the site already ships) and cached at the edge for a day.
 */
import { notFoundPage, renderArtistPage, type ArtistRow, type Similar } from '../_lib/artistPage'

type Env = {
  ASSETS: { fetch: (request: Request | string) => Promise<Response> }
  SUPABASE_URL?: string
  SUPABASE_KEY?: string
}

// Public values, the same ones the site's own JavaScript uses.
const SUPABASE_URL = 'https://bgampwegdzazptfejnle.supabase.co'
const SUPABASE_KEY = 'sb_publishable_KQcBNfGCRaOMWzeZVNW9kw_NWDhYAdy'
const CACHE_SECONDS = 24 * 60 * 60
const FIELDS = 'id,name,type,country,begin_year,end_year,ended,primary_genre,wiki_title,similar_ids'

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

async function supabase<T>(env: Env, query: string): Promise<T> {
  const key = env.SUPABASE_KEY ?? SUPABASE_KEY
  const response = await fetch(`${env.SUPABASE_URL ?? SUPABASE_URL}/rest/v1/bands?${query}`, {
    headers: { apikey: key, accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`Supabase ${response.status}`)
  return response.json() as Promise<T>
}

const html = (body: string, status: number, cache: string) =>
  new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': cache },
  })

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

  // One cached copy per artist, whatever query string was added (share links, tracking).
  const cacheKey = new Request(`${url.origin}/artist/${encodeURIComponent(slug)}`)
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default
  const cached = await cache?.match(cacheKey)
  if (cached) return cached

  const index = await (await env.ASSETS.fetch(`${url.origin}/`)).text()
  const slugs = await loadSlugs(env, url.origin)
  const id = slugs.byslug.get(slug) ?? slugs.byslug.get(slug.toLowerCase())
  if (!id) return html(notFoundPage(index), 404, 'public, max-age=300')

  // An address typed with different capitals points to the one canonical address.
  if (slugs.byslug.get(slug) === undefined) {
    const target = `/artist/${encodeURIComponent(slugs.byId.get(id)!)}${url.search}`
    return Response.redirect(`${url.origin}${target}`, 301)
  }

  let body: string
  try {
    const [artist] = await supabase<(ArtistRow & { similar_ids: string[] | null })[]>(
      env,
      `select=${FIELDS}&id=eq.${encodeURIComponent(id)}`,
    )
    if (!artist) return html(notFoundPage(index), 404, 'public, max-age=300')
    const similarIds = (artist.similar_ids ?? []).slice(0, 10)
    const rows = similarIds.length
      ? await supabase<{ id: string; name: string }[]>(env, `select=id,name&id=in.(${similarIds.map(encodeURIComponent).join(',')})`)
      : []
    const names = new Map(rows.map((row) => [row.id, row.name]))
    const similar: Similar[] = similarIds
      .filter((similarId) => names.has(similarId))
      .map((similarId) => ({ name: names.get(similarId)!, slug: slugs.byId.get(similarId) ?? null }))
    body = renderArtistPage(index, artist, slug, similar)
  } catch {
    // Supabase unreachable: still open the app on the artist, but don't cache this copy.
    return html(index, 200, 'no-store')
  }

  const response = html(body, 200, `public, max-age=300, s-maxage=${CACHE_SECONDS}`)
  if (cache) waitUntil(cache.put(cacheKey, response.clone()))
  return response
}
