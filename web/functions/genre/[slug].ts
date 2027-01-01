/** GET /genre/<slug>: a genre's artists, then the start of its Wikipedia article. */
import { genreNotFoundPage, genrePath, renderGenrePage, type Genre } from '../_lib/genrePage'
import { loadGenres, type AssetsEnv } from '../_lib/genres'
import { edgeCache, html } from '../_lib/html'
import { fetchGenreIntro } from '../_lib/wikipedia'

const CACHE_SECONDS = 24 * 60 * 60
/** A page that had to do without its Wikipedia text is made again sooner. */
const PARTIAL_CACHE_SECONDS = 60 * 60
/** Raise it when the page's design changes, so cached copies are made again. */
const PAGE_VERSION = 3

export const onRequestGet = async ({
  request,
  env,
  params,
  waitUntil,
}: {
  request: Request
  env: AssetsEnv
  params: { slug: string | string[] }
  waitUntil: (promise: Promise<unknown>) => void
}): Promise<Response> => {
  const { origin, search } = new URL(request.url)
  const raw = Array.isArray(params.slug) ? params.slug.join('/') : params.slug
  let slug: string
  try {
    slug = decodeURIComponent(raw).toLowerCase()
  } catch {
    slug = raw
  }
  let genres: Genre[]
  try {
    genres = await loadGenres(env, origin)
  } catch {
    return html('Try again in a few minutes.', 503, 'no-store')
  }
  const genre = genres.find((entry) => entry.slug === slug)
  if (!genre) return html(genreNotFoundPage(), 404, 'public, max-age=300')
  if (raw !== genre.slug) return Response.redirect(`${origin}${genrePath(genre.slug)}${search}`, 301)

  const cache = edgeCache()
  const cacheKey = new Request(`${origin}${genrePath(slug)}?updated=${genre.updated}&page=${PAGE_VERSION}`)
  const cached = await cache?.match(cacheKey)
  if (cached) return cached

  let seconds = CACHE_SECONDS
  const intro = await fetchGenreIntro(genre.wiki ?? genre.label, genre.wiki !== undefined).catch(() => {
    seconds = PARTIAL_CACHE_SECONDS
    return null
  })
  const response = html(renderGenrePage(genre, genres, intro), 200, `public, max-age=300, s-maxage=${seconds}`)
  if (cache) waitUntil(cache.put(cacheKey, response.clone()))
  return response
}
