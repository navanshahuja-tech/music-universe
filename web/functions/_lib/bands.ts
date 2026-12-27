/** Read-only access to public.bands, with the public values the site's own JavaScript uses. */
export type BandsEnv = { SUPABASE_URL?: string; SUPABASE_KEY?: string }

const SUPABASE_URL = 'https://bgampwegdzazptfejnle.supabase.co'
const SUPABASE_KEY = 'sb_publishable_KQcBNfGCRaOMWzeZVNW9kw_NWDhYAdy'
const TIMEOUT_MS = 8000

export async function queryBands<T>(env: BandsEnv, query: string): Promise<T> {
  const response = await fetch(`${env.SUPABASE_URL ?? SUPABASE_URL}/rest/v1/bands?${query}`, {
    headers: { apikey: env.SUPABASE_KEY ?? SUPABASE_KEY, accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Supabase ${response.status}`)
  return response.json() as Promise<T>
}
