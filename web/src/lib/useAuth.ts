import { useCallback, useEffect, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { rememberReturn } from './returnTo'
import { supabase } from './supabase'

export type Auth = {
  /** False when Supabase isn't configured: sign-in and favourites are hidden. */
  available: boolean
  user: User | null
  /** True until the stored session (or the OAuth redirect) has been read. */
  loading: boolean
  signIn: () => Promise<void>
  signOut: () => Promise<void>
}

/** Google sign-in through Supabase Auth. The first sign-in creates the account. */
export function useAuth(): Auth {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(Boolean(supabase))

  useEffect(() => {
    if (!supabase) return
    let active = true
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (active) setUser(data.session?.user ?? null)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null)
      setLoading(false)
    })
    return () => {
      active = false
      data.subscription.unsubscribe()
    }
  }, [])

  const signIn = useCallback(async () => {
    if (!supabase) return
    // Come back to the same artist and view after Google sends the user back.
    rememberReturn()
    await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + window.location.pathname },
    })
  }, [])

  const signOut = useCallback(async () => {
    if (!supabase) return
    const { error } = await supabase.auth.signOut()
    // The server couldn't be reached: still sign out on this device.
    if (error) await supabase.auth.signOut({ scope: 'local' })
  }, [])

  return { available: Boolean(supabase), user, loading, signIn, signOut }
}
