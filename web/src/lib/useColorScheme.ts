import { useEffect, useState } from 'react'

const QUERY = '(prefers-color-scheme: light)'

/** True while the device asks for a light colour scheme; follows changes live. */
export function usePrefersLight(): boolean {
  const [light, setLight] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(QUERY).matches,
  )
  useEffect(() => {
    if (!window.matchMedia) return
    const media = window.matchMedia(QUERY)
    const onChange = () => setLight(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])
  return light
}
