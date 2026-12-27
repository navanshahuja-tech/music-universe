import type { Genre } from './genrePage'

export type AssetsEnv = { ASSETS: { fetch: (request: Request | string) => Promise<Response> } }

let genresPromise: Promise<Genre[]> | null = null

/** public/genres.json, read once by each running copy of the Functions. */
export function loadGenres(env: AssetsEnv, origin: string): Promise<Genre[]> {
  genresPromise ??= env.ASSETS.fetch(`${origin}/genres.json`)
    .then((response) => {
      if (!response.ok) throw new Error(`genres.json: ${response.status}`)
      return response.json() as Promise<Genre[]>
    })
    .catch((error: unknown) => {
      genresPromise = null
      throw error
    })
  return genresPromise
}
