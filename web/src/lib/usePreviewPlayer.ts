import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchBandPreviews, type TrackPreview } from './itunes'

export type PreviewPlayer = ReturnType<typeof usePreviewPlayer>

/**
 * Audio previews for the selected band, played through one shared <audio> element.
 *
 * Auto-play rule ("sticky pause"): selecting a band auto-plays its first preview
 * while `autoPlayEnabled` is true. Pausing manually turns it off for later
 * selections; pressing Play anywhere turns it back on. Closing the artist panel
 * (`stop`) pauses without changing the preference.
 */
export function usePreviewPlayer() {
  const audioRef = useRef<HTMLAudioElement>(null)
  const requestRef = useRef<AbortController | null>(null)
  const [previews, setPreviews] = useState<TrackPreview[]>([])
  const [previewsLoading, setPreviewsLoading] = useState(false)
  const [currentTrack, setCurrentTrack] = useState<TrackPreview | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(30)
  const [muted, setMuted] = useState(false)
  const [autoPlayEnabled, setAutoPlayEnabledState] = useState(true)
  // Mirrors autoPlayEnabled for async callbacks (fetch completion).
  const autoPlayRef = useRef(true)

  const setAutoPlayEnabled = useCallback((enabled: boolean) => {
    autoPlayRef.current = enabled
    setAutoPlayEnabledState(enabled)
  }, [])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    const onTime = () => setCurrentTime(audio.currentTime)
    const onMeta = () => setDuration(Number.isFinite(audio.duration) ? audio.duration : 30)
    const onPlay = () => setIsPlaying(true)
    const onPause = () => setIsPlaying(false)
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
    return () => {
      audio.removeEventListener('timeupdate', onTime)
      audio.removeEventListener('loadedmetadata', onMeta)
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('ended', onEnded)
      requestRef.current?.abort()
      audio.pause()
    }
  }, [])

  /** Load a track into the shared element and try to play it. Never throws. */
  const startTrack = useCallback((track: TrackPreview) => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.src !== track.previewUrl) {
      audio.src = track.previewUrl
      setCurrentTime(0)
      setDuration(30)
    }
    setCurrentTrack(track)
    // Browsers may block playback before any user interaction: stay silent and
    // leave the Play button ready.
    audio.play().catch(() => setIsPlaying(false))
  }, [])

  /** Fetch previews for a newly selected band; auto-play if enabled. */
  const loadBand = useCallback(
    async (bandName: string) => {
      requestRef.current?.abort()
      const controller = new AbortController()
      requestRef.current = controller
      const audio = audioRef.current
      audio?.pause()
      setCurrentTrack(null)
      setCurrentTime(0)
      setDuration(30)
      setPreviews([])
      setPreviewsLoading(true)
      try {
        const tracks = await fetchBandPreviews(bandName, controller.signal)
        if (requestRef.current !== controller) return
        setPreviews(tracks)
        setPreviewsLoading(false)
        if (tracks.length) {
          if (autoPlayRef.current) startTrack(tracks[0])
          else setCurrentTrack(tracks[0])
        }
      } catch {
        // Aborted by a newer selection; that request owns the state now.
        if (requestRef.current === controller) setPreviewsLoading(false)
      }
    },
    [startTrack],
  )

  /** Play/pause from a track row or the control bar. */
  const togglePlay = useCallback(
    (track?: TrackPreview) => {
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
      startTrack(target)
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
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    muted,
    autoPlayEnabled,
    loadBand,
    togglePlay,
    stop,
    seek,
    toggleMute,
  }
}
