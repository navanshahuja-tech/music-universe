import { useCallback, useEffect, useRef, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { track } from './track'

/** Band starred while signed out; saved once the user is back from Google sign-in. */
const PENDING_KEY = 'mu-pending-favourite'
const EMPTY: ReadonlySet<string> = new Set()

export type Favourites = {
  ids: ReadonlySet<string>
  /** The favourites have been loaded for the signed-in user. */
  loaded: boolean
  error: string
  /** Asks for the favourites again after they couldn't be loaded. */
  retry: () => void
  /** Star or unstar a band. Signed out, it remembers the band and starts sign-in. */
  toggle: (bandId: string) => void
}

/** An abandoned sign-in's star is forgotten after this long. */
const PENDING_MAX_AGE_MS = 15 * 60 * 1000
/** Waits before asking again when the favourites can't be loaded. */
const RETRY_DELAYS_MS = [1500, 5000]

/** The band starred just before signing in; saved as "<id>|<time>". */
function readPending(): string | null {
  try {
    const [id, at] = (window.localStorage.getItem(PENDING_KEY) ?? '').split('|')
    if (!id || !(Date.now() - Number(at) < PENDING_MAX_AGE_MS)) {
      window.localStorage.removeItem(PENDING_KEY)
      return null
    }
    return id
  } catch {
    return null
  }
}

function writePending(bandId: string | null) {
  try {
    if (bandId) window.localStorage.setItem(PENDING_KEY, `${bandId}|${Date.now()}`)
    else window.localStorage.removeItem(PENDING_KEY)
  } catch {
    // Storage blocked: the star just isn't carried across sign-in.
  }
}

export function useFavourites(
  user: User | null,
  authLoading: boolean,
  signIn: () => Promise<void>,
): Favourites {
  const userId = user?.id ?? null
  // State is tagged with its owner, so another user (or signing out) never sees it.
  const [state, setState] = useState<{
    owner: string | null
    ids: ReadonlySet<string>
    loaded: boolean
  }>(() => ({ owner: null, ids: new Set(), loaded: false }))
  // Stars tapped before the saved list arrived (true: added), applied on top of it.
  const earlyRef = useRef(new Map<string, boolean>())
  const [attempt, setAttempt] = useState(0)
  const [errorState, setErrorState] = useState<{ owner: string | null; message: string }>({
    owner: null,
    message: '',
  })
  const own = state.owner === userId && userId !== null
  const loaded = own && state.loaded
  const ids = own ? state.ids : EMPTY
  const error = errorState.owner === userId ? errorState.message : ''
  const setIds = useCallback(
    (update: (current: ReadonlySet<string>) => ReadonlySet<string>) =>
      setState((current) => ({ ...current, ids: update(current.ids) })),
    [],
  )

  const save = useCallback(async (bandId: string, add: boolean) => {
    if (!supabase) return
    const query = add
      ? supabase.from('favourites').upsert({ band_id: bandId }, { ignoreDuplicates: true })
      : supabase.from('favourites').delete().eq('band_id', bandId)
    const { error: saveError } = await query
    if (!saveError) {
      // Counted only once it is saved.
      if (add) track('favourite_added', bandId)
      return
    }
    // Roll back the optimistic change.
    earlyRef.current.delete(bandId)
    setIds((current) => {
      const next = new Set(current)
      if (add) next.delete(bandId)
      else next.add(bandId)
      return next
    })
    const message = add ? 'Could not save this favourite.' : 'Could not remove this favourite.'
    setErrorState(({ owner }) => ({ owner, message }))
    // Only about this tap, so it doesn't linger on the next artist's panel.
    setTimeout(
      () => setErrorState((current) => (current.message === message ? { ...current, message: '' } : current)),
      6000,
    )
  }, [setIds])

  // Load the user's favourites (and save a star made before signing in).
  useEffect(() => {
    if (!supabase || !userId) return
    const client = supabase
    let active = true
    const early = earlyRef.current
    void (async () => {
      const pending = readPending()
      if (pending) {
        writePending(null)
        const { error: pendingError } = await client
          .from('favourites')
          .upsert({ band_id: pending }, { ignoreDuplicates: true })
        if (!pendingError) track('favourite_added', pending, { after_sign_in: true })
      }
      let { data, error: loadError } = await client.from('favourites').select('band_id')
      for (const delay of RETRY_DELAYS_MS) {
        if (!loadError || !active) break
        await new Promise((resolve) => setTimeout(resolve, delay))
        if (!active) return
        ;({ data, error: loadError } = await client.from('favourites').select('band_id'))
      }
      if (!active) return
      if (loadError || !data) {
        setErrorState({ owner: userId, message: 'Could not load your favourites.' })
        return
      }
      const saved = new Set(data.map((row) => row.band_id as string))
      for (const [bandId, added] of early) {
        if (added) saved.add(bandId)
        else saved.delete(bandId)
      }
      early.clear()
      setState({ owner: userId, ids: saved, loaded: true })
      setErrorState({ owner: userId, message: '' })
    })()
    return () => {
      active = false
    }
  }, [attempt, userId])
  // Another user's early stars are never applied to this one's list.
  useEffect(() => {
    const early = earlyRef.current
    return () => early.clear()
  }, [userId])
  const retry = useCallback(() => {
    setErrorState((current) => ({ ...current, message: '' }))
    setAttempt((n) => n + 1)
  }, [])

  const toggle = useCallback(
    (bandId: string) => {
      if (!supabase) return
      if (!userId) {
        if (authLoading) return
        writePending(bandId)
        void signIn()
        return
      }
      const add = !ids.has(bandId)
      if (loaded) setErrorState({ owner: userId, message: '' })
      else earlyRef.current.set(bandId, add)
      setState((current) => {
        const mine = current.owner === userId
        const next = new Set(mine ? current.ids : [])
        if (add) next.add(bandId)
        else next.delete(bandId)
        return { owner: userId, ids: next, loaded: mine && current.loaded }
      })
      void save(bandId, add)
    },
    [authLoading, ids, loaded, save, signIn, userId],
  )

  return { ids, loaded, error, retry, toggle }
}
