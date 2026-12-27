import type { ArtistRow } from './artistPage'

/** Read-only access to public.bands, with the public values the site's own JavaScript uses. */
export type BandsEnv = { SUPABASE_URL?: string; SUPABASE_KEY?: string }

const SUPABASE_URL = 'https://bgampwegdzazptfejnle.supabase.co'
const SUPABASE_KEY = 'sb_publishable_KQcBNfGCRaOMWzeZVNW9kw_NWDhYAdy'
const TIMEOUT_MS = 8000

async function read<T>(env: BandsEnv, path: string): Promise<T> {
  const response = await fetch(`${env.SUPABASE_URL ?? SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: env.SUPABASE_KEY ?? SUPABASE_KEY, accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Supabase ${response.status}`)
  return response.json() as Promise<T>
}

export const queryBands = <T>(env: BandsEnv, query: string) => read<T>(env, `bands?${query}`)

/** What public.artist_page returns (supabase/migrations/20261227000000_artist_page.sql). */
export type ArtistPageData = {
  artist: ArtistRow
  similar: ArtistRow[]
  more: { id: string; name: string }[]
}

/** The artist, similar artists and further ones in one request; null for an unknown id. */
export const queryArtistPage = (env: BandsEnv, id: string) =>
  read<ArtistPageData | null>(env, `rpc/artist_page?artist_id=${encodeURIComponent(id)}`)
