import { useCallback, useEffect, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { track } from './track'

/** Band starred while signed out; saved once the user is back from Google sign-in. */
const PENDING_KEY = 'mu-pending-favourite'
const EMPTY: ReadonlySet<string> = new Set()

export type Favourites = {
  ids: ReadonlySet<string>
  /** Favourites marked "all-time favourite" (weight 2 in the taste centre). */
  top: ReadonlySet<string>
  /** The favourites have been loaded for the signed-in user. */
  loaded: boolean
  error: string
  /** Star or unstar a band. Signed out, it remembers the band and starts sign-in. */
  toggle: (bandId: string) => void
  /** Mark or unmark a favourite as an all-time favourite (the caller keeps the limit). */
  setTop: (bandId: string, top: boolean) => void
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
    top: ReadonlySet<string>
  }>(() => ({ owner: null, ids: new Set(), top: new Set() }))
  const [errorState, setErrorState] = useState<{ owner: string | null; message: string }>({
    owner: null,
    message: '',
  })
  const loaded = state.owner === userId && userId !== null
  const ids = loaded ? state.ids : EMPTY
  const top = loaded ? state.top : EMPTY
  const error = errorState.owner === userId ? errorState.message : ''
  const setIds = useCallback(
    (update: (current: ReadonlySet<string>) => ReadonlySet<string>) =>
      setState((current) => {
        const ids = update(current.ids)
        // An unstarred band is no longer an all-time favourite either.
        const top = [...current.top].every((id) => ids.has(id))
          ? current.top
          : new Set([...current.top].filter((id) => ids.has(id)))
        return { ...current, ids, top }
      }),
    [],
  )
  const setTopIds = useCallback(
    (update: (current: ReadonlySet<string>) => ReadonlySet<string>) =>
      setState((current) => ({ ...current, top: update(current.top) })),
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
      const { data, error: loadError } = await client.from('favourites').select('band_id, top')
      if (!active) return
      if (loadError) {
        setErrorState({ owner: userId, message: 'Could not load your favourites.' })
        return
      }
      setState({
        owner: userId,
        ids: new Set(data.map((row) => row.band_id as string)),
        top: new Set(data.filter((row) => row.top === true).map((row) => row.band_id as string)),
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

  const setTop = useCallback(
    (bandId: string, on: boolean) => {
      const client = supabase
      if (!client || !userId || !ids.has(bandId)) return
      const change = (current: ReadonlySet<string>, add: boolean) => {
        const next = new Set(current)
        if (add) next.add(bandId)
        else next.delete(bandId)
        return next
      }
      setErrorState({ owner: userId, message: '' })
      setTopIds((current) => change(current, on))
      void (async () => {
        const { error: saveError } = await client
          .from('favourites')
          .update({ top: on })
          .eq('band_id', bandId)
        if (!saveError) return
        setTopIds((current) => change(current, !on))
        setErrorState(({ owner }) => ({ owner, message: 'Could not save this change.' }))
      })()
    },
    [ids, setTopIds, userId],
  )

  return { ids, top, loaded, error, toggle, setTop }
}
