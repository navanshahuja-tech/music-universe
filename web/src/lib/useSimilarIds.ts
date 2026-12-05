import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'

/** Similar-artist ids per artist, kept for the session (they only change with a rebuild). */
const cache = new Map<string, readonly string[]>()

/**
 * `similar_ids` of the given artists from Supabase (public `bands`, so it works signed
 * out too, e.g. for a shared taste link). Returns what is known so far; failures leave
 * artists out, which only means fewer stretch picks.
 */
export function useSimilarIds(ids: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const key = [...ids].sort().join(',')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    const client = supabase
    const missing = key ? key.split(',').filter((id) => !cache.has(id)) : []
    if (!client || !missing.length) return
    let active = true
    void (async () => {
      for (let start = 0; start < missing.length; start += 50) {
        const chunk = missing.slice(start, start + 50)
        const { data, error } = await client.from('bands').select('id, similar_ids').in('id', chunk)
        if (error || !data) return
        for (const row of data) {
          cache.set(row.id as string, Array.isArray(row.similar_ids) ? (row.similar_ids as string[]) : [])
        }
      }
      if (active) setVersion((current) => current + 1)
    })()
    return () => {
      active = false
    }
  }, [key])

  return useMemo(() => {
    void version
    const known = new Map<string, readonly string[]>()
    for (const id of key ? key.split(',') : []) {
      const similar = cache.get(id)
      if (similar) known.set(id, similar)
    }
    return known
  }, [key, version])
}
