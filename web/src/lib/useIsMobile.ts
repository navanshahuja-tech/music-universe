import { useEffect, useState } from 'react'

/** Phone-sized layout breakpoint, shared with the `max-width: 767px` CSS rules. */
export const MOBILE_QUERY = '(max-width: 767px)'

export function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches
}

/** True on phone-sized screens; updates on resize / rotation. */
export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(isMobileViewport)
  useEffect(() => {
    const query = window.matchMedia(MOBILE_QUERY)
    const update = () => setMobile(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return mobile
}
