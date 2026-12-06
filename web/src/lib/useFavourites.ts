import { useCallback, useEffect, useState } from 'react'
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
  /** Star or unstar a band. Signed out, it remembers the band and starts sign-in. */
  toggle: (bandId: string) => void
}

function readPending(): string | null {
  try {
    return window.localStorage.getItem(PENDING_KEY)
  } catch {
    return null
  }
}

function writePending(bandId: string | null) {
  try {
    if (bandId) window.localStorage.setItem(PENDING_KEY, bandId)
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
  }>(() => ({ owner: null, ids: new Set() }))
  const [errorState, setErrorState] = useState<{ owner: string | null; message: string }>({
    owner: null,
    message: '',
  })
  const loaded = state.owner === userId && userId !== null
  const ids = loaded ? state.ids : EMPTY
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
    setIds((current) => {
      const next = new Set(current)
      if (add) next.delete(bandId)
      else next.add(bandId)
      return next
    })
    setErrorState(({ owner }) => ({
      owner,
      message: add ? 'Could not save this favourite.' : 'Could not remove this favourite.',
    }))
  }, [setIds])

  // Load the user's favourites (and save a star made before signing in).
  useEffect(() => {
    if (!supabase || !userId) return
    const client = supabase
    let active = true
    void (async () => {
      const pending = readPending()
      if (pending) {
        writePending(null)
        const { error: pendingError } = await client
          .from('favourites')
          .upsert({ band_id: pending }, { ignoreDuplicates: true })
        if (!pendingError) track('favourite_added', pending, { after_sign_in: true })
      }
      const { data, error: loadError } = await client.from('favourites').select('band_id')
      if (!active) return
      if (loadError) {
        setErrorState({ owner: userId, message: 'Could not load your favourites.' })
        return
      }
      setState({
        owner: userId,
        ids: new Set(data.map((row) => row.band_id as string)),
      })
      setErrorState({ owner: userId, message: '' })
    })()
    return () => {
      active = false
    }
  }, [userId])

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
      setErrorState({ owner: userId, message: '' })
      setIds((current) => {
        const next = new Set(current)
        if (add) next.add(bandId)
        else next.delete(bandId)
        return next
      })
      void save(bandId, add)
    },
    [authLoading, ids, save, setIds, signIn, userId],
  )

  return { ids, loaded, error, toggle }
}
