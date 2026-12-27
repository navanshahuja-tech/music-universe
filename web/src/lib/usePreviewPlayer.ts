import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchBandPreviews, fetchLivePreviews, PreviewsUnavailable, type TrackPreview } from './itunes'
import { loadLiveData } from './useLiveData'
import { track as trackEvent } from './track'

export type PreviewPlayer = ReturnType<typeof usePreviewPlayer>

/**
 * Audio previews for the selected band, played through one shared <audio> element.
 *
 * Auto-play rule ("sticky pause"): selecting a band auto-plays its first preview
 * while `autoPlayEnabled` is true. Pausing manually turns it off for later
 * selections; pressing Play anywhere turns it back on. Closing the artist panel
 * (`stop`) pauses without changing the preference.
 */
/** Ends a silent iOS unlock early, restoring the mute state, before real playback. */
function endPriming(
  audio: HTMLAudioElement,
  primingRef: { current: { wasMuted: boolean; time: number } | null },
) {
  if (!primingRef.current) return
  audio.muted = primingRef.current.wasMuted
  primingRef.current = null
}

export function usePreviewPlayer() {
  const audioRef = useRef<HTMLAudioElement>(null)
  const requestRef = useRef<AbortController | null>(null)
  const [previews, setPreviews] = useState<TrackPreview[]>([])
  const [previewsLoading, setPreviewsLoading] = useState(false)
  /** The previews couldn't be looked up (which doesn't mean the artist has none). */
  const [previewsFailed, setPreviewsFailed] = useState(false)
  /** Address of a preview that wouldn't load or play. */
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const [currentTrack, setCurrentTrack] = useState<TrackPreview | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(30)
  const [muted, setMuted] = useState(false)
  const [autoPlayEnabled, setAutoPlayEnabledState] = useState(true)
  // Mirrors autoPlayEnabled for async callbacks (fetch completion).
  const autoPlayRef = useRef(true)
  // iOS Safari allows play() only inside a tap until the element has played once.
  // `primedRef`: it has; `primingRef`: a silent unlock is in progress.
  const primedRef = useRef(false)
  // Set when the user picks a track while a band's previews are still loading,
  // so the late auto-play doesn't replace their choice.
  const userChoseRef = useRef(false)
  const primingRef = useRef<{ wasMuted: boolean; time: number } | null>(null)

  const setAutoPlayEnabled = useCallback((enabled: boolean) => {
    autoPlayRef.current = enabled
    setAutoPlayEnabledState(enabled)
  }, [])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    const onTime = () => setCurrentTime(audio.currentTime)
    const onMeta = () => setDuration(Number.isFinite(audio.duration) ? audio.duration : 30)
    const onPlay = () => {
      primedRef.current = true
      if (!primingRef.current) setIsPlaying(true)
    }
    const onPause = () => setIsPlaying(false)
    const onError = () => {
      setIsPlaying(false)
      if (audio.src) setFailedUrl(audio.src)
    }
    const onEnded = () => {
      audio.currentTime = 0
      setCurrentTime(0)
      setIsPlaying(false)
    }
    audio.addEventListener('timeupdate', onTime)
    audio.addEventListener('loadedmetadata', onMeta)
    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('ended', onEnded)
    audio.addEventListener('error', onError)
    return () => {
      audio.removeEventListener('timeupdate', onTime)
      audio.removeEventListener('loadedmetadata', onMeta)
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('ended', onEnded)
      audio.removeEventListener('error', onError)
      requestRef.current?.abort()
      audio.pause()
    }
  }, [])

  /**
   * Call at the start of a tap whose sound only starts after a network wait (iOS
   * would otherwise block it). Plays the loaded track muted for a moment and
   * pauses it again, which unlocks the element for later play() calls. It does
   * nothing once anything has played, or when no track is loaded.
   */
  const primeAudio = useCallback(() => {
    const audio = audioRef.current
    if (!audio || primedRef.current || primingRef.current || !audio.paused || !audio.src) return
    const priming = { wasMuted: audio.muted, time: audio.currentTime }
    primingRef.current = priming
    audio.muted = true
    audio
      .play()
      .then(() => {
        // A real track may have started meanwhile; then leave it playing.
        if (primingRef.current !== priming) return
        audio.pause()
        audio.currentTime = priming.time
      })
      .catch(() => {})
      .finally(() => {
        if (primingRef.current !== priming) return
        audio.muted = priming.wasMuted
        primingRef.current = null
      })
  }, [])

  /** Load a track into the shared element and try to play it. Never throws. */
  const startTrack = useCallback((track: TrackPreview) => {
    const audio = audioRef.current
    if (!audio) return
    endPriming(audio, primingRef)
    setFailedUrl(null)
    // After a failed load the same address must be set again to be fetched again.
    if (audio.src !== track.previewUrl || audio.error) {
      audio.src = track.previewUrl
      setCurrentTime(0)
      setDuration(30)
    }
    setCurrentTrack(track)
    // Browsers may block playback before any user interaction: stay silent and
    // leave the Play button ready.
    audio.play().catch(() => setIsPlaying(false))
  }, [])

  /**
   * Fetch previews for a newly selected band; auto-play if enabled. With no previews
   * of its own, its most-played live songs (by artist id, from setlist.fm) are tried.
   */
  const loadBand = useCallback(
    async (bandName: string, artistId?: string) => {
      requestRef.current?.abort()
      const controller = new AbortController()
      requestRef.current = controller
      userChoseRef.current = false
      const audio = audioRef.current
      audio?.pause()
      setCurrentTrack(null)
      setCurrentTime(0)
      setDuration(30)
      setPreviews([])
      setPreviewsLoading(true)
      setPreviewsFailed(false)
      setFailedUrl(null)
      try {
        let tracks = await fetchBandPreviews(bandName, controller.signal)
        if (requestRef.current !== controller) return
        if (!tracks.length && artistId) {
          const live = await loadLiveData(artistId).catch(() => null)
          if (requestRef.current !== controller) return
          const songs = live?.status === 'ok' ? live.topSongs.map((song) => song.name) : []
          if (songs.length) tracks = await fetchLivePreviews(bandName, songs, controller.signal)
          if (requestRef.current !== controller) return
        }
        setPreviews(tracks)
        setPreviewsLoading(false)
        if (tracks.length && !userChoseRef.current) {
          if (autoPlayRef.current) startTrack(tracks[0])
          else setCurrentTrack(tracks[0])
        }
      } catch (error: unknown) {
        // Aborted by a newer selection: that request owns the state now.
        if (requestRef.current !== controller) return
        setPreviewsLoading(false)
        setPreviewsFailed(error instanceof PreviewsUnavailable)
      }
    },
    [startTrack],
  )

  /** Play/pause from a track row, the control bar or the Live tab (`from`). */
  const togglePlay = useCallback(
    (track?: TrackPreview, from: 'previews' | 'live' = 'previews') => {
      const audio = audioRef.current
      const target = track ?? currentTrack
      if (!audio || !target) return
      const isCurrent = currentTrack?.previewUrl === target.previewUrl
      if (isCurrent && !audio.paused) {
        audio.pause()
        setAutoPlayEnabled(false)
        return
      }
      setAutoPlayEnabled(true)
      userChoseRef.current = true
      startTrack(target)
      trackEvent('preview_played', undefined, { from })
    },
    [currentTrack, setAutoPlayEnabled, startTrack],
  )

  /** Pause and cancel loading without changing the auto-play preference. */
  const stop = useCallback(() => {
    requestRef.current?.abort()
    requestRef.current = null
    audioRef.current?.pause()
    setPreviewsLoading(false)
  }, [])

  const seek = useCallback((seconds: number) => {
    const audio = audioRef.current
    if (!audio) return
    audio.currentTime = seconds
    setCurrentTime(seconds)
  }, [])

  const toggleMute = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.muted = !audio.muted
    setMuted(audio.muted)
  }, [])

  return {
    audioRef,
    previews,
    previewsLoading,
    previewsFailed,
    failedUrl,
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    muted,
    autoPlayEnabled,
    loadBand,
    togglePlay,
    primeAudio,
    stop,
    seek,
    toggleMute,
  }
}
