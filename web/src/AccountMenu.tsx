import { useEffect, useRef } from 'react'
import type { User } from '@supabase/supabase-js'
import { Info, LogIn, LogOut, UserRound } from 'lucide-react'

type AccountMenuProps = {
  open: boolean
  setOpen: (update: boolean | ((open: boolean) => boolean)) => void
  user: User | null
  /** Sign-in is configured (Supabase available) and isn't still being checked. */
  canSignIn: boolean
  favouriteCount: number
  onSignIn: () => void
  onSignOut: () => void
  /** Phones: the top bar has no room for an About button, so the menu has it. */
  onAbout?: () => void
}

/** The profile button in the top bar and its menu. */
export function AccountMenu({
  open,
  setOpen,
  user,
  canSignIn,
  favouriteCount,
  onSignIn,
  onSignOut,
  onAbout,
}: AccountMenuProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  // The menu closes on a click or tap outside it, and on Escape.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, setOpen])

  const item = (action: () => void) => () => {
    setOpen(false)
    action()
  }
  return (
    <div className="account-menu-wrap" ref={wrapRef}>
      <button
        className={`account-avatar ${user ? '' : 'is-guest'} ${open ? 'open' : ''}`}
        onClick={() => setOpen((current) => !current)}
        aria-label="Account"
        aria-haspopup="menu"
        aria-expanded={open}
        title={user?.email ?? 'Account'}
      >
        {!user ? (
          <UserRound size={17} />
        ) : typeof user.user_metadata?.avatar_url === 'string' ? (
          <img src={user.user_metadata.avatar_url} alt="" referrerPolicy="no-referrer" />
        ) : (
          <span>{(user.email ?? '?').charAt(0).toUpperCase()}</span>
        )}
      </button>
      {open && (
        <div className="account-menu" role="menu">
          {user ? (
            <>
              <div className="account-email">{user.email}</div>
              <div className="account-count">
                {favouriteCount} favourite{favouriteCount === 1 ? '' : 's'}
              </div>
            </>
          ) : (
            canSignIn && (
              <>
                <div className="account-count">Sign in with Google to save favourite artists</div>
                <button role="menuitem" className="account-item" onClick={item(onSignIn)}>
                  <LogIn size={14} />
                  Sign in
                </button>
              </>
            )
          )}
          {onAbout && (
            <button role="menuitem" className="account-item" onClick={item(onAbout)}>
              <Info size={14} />
              About this map
            </button>
          )}
          {user && (
            <button role="menuitem" className="account-item" onClick={item(onSignOut)}>
              <LogOut size={14} />
              Sign out
            </button>
          )}
          <a className="account-privacy" href="/privacy.html">
            Privacy policy
          </a>
        </div>
      )}
    </div>
  )
}
