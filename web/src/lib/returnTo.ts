/**
 * Where to come back to after Google sign-in. Supabase sends the browser back to the
 * bare site address, so the page the user was on (`/artist/<slug>` or `?artist=…`) is kept here
 * for a few minutes and restored once the session has been read.
 */
const KEY = 'mu-return-to'
const MAX_AGE_MS = 15 * 60 * 1000

export function rememberReturn(): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ search: `${window.location.pathname}${window.location.search}`, at: Date.now() }))
  } catch {
    // Storage blocked: sign-in still works, it just returns to the start.
  }
}

/** The saved path and query (removed once read), or null if none or too old. */
export function takeReturn(): string | null {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return null
    window.localStorage.removeItem(KEY)
    const saved = JSON.parse(raw) as { search?: unknown; at?: unknown }
    if (typeof saved.search !== 'string' || typeof saved.at !== 'number') return null
    if (Date.now() - saved.at > MAX_AGE_MS) return null
    // Older entries hold only the query string.
    return saved.search.startsWith('/') ? saved.search : `/${saved.search}`
  } catch {
    return null
  }
}
