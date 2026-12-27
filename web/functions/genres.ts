/** GET /genres: every genre that has a page. */
import { renderGenresPage } from './_lib/genrePage'
import { loadGenres, type AssetsEnv } from './_lib/genres'
import { html } from './_lib/html'

export const onRequestGet = async ({ request, env }: { request: Request; env: AssetsEnv }): Promise<Response> => {
  try {
    return html(renderGenresPage(await loadGenres(env, new URL(request.url).origin)), 200, 'public, max-age=300')
  } catch {
    return html('Try again in a few minutes.', 503, 'no-store')
  }
}
