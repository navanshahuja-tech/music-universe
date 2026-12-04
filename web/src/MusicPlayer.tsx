import { useState } from 'react'
import { ExternalLink, Headphones, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import type { PreviewPlayer } from './lib/usePreviewPlayer'

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** Album artwork for the artist header, falling back to the headphones icon. */
export function ArtistArtwork({ url, name }: { url?: string; name: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  if (!url || failedUrl === url) return <Headphones size={27} strokeWidth={1.5} />
  return (
    <img
      className="artist-artwork"
      src={url}
      alt={`Album artwork for ${name}`}
      onError={() => setFailedUrl(url)}
    />
  )
}

/** "Top previews" list: skeleton while loading, up to 3 playable tracks. */
export function TopPreviews({ player }: { player: PreviewPlayer }) {
  const { previews, previewsLoading, currentTrack, isPlaying, togglePlay } = player
  return (
    <div className="detail-section">
      <div className="section-title">
        <span>TOP PREVIEWS</span>
        <span>ITUNES · 30S</span>
      </div>
      {previewsLoading ? (
        <div className="preview-list" aria-busy="true" aria-label="Loading previews">
          {[0, 1, 2].map((index) => (
            <div key={index} className="preview-row preview-skeleton">
              <span className="skeleton-dot" />
              <span className="skeleton-lines">
                <i />
                <i />
              </span>
            </div>
          ))}
        </div>
      ) : previews.length ? (
        <div className="preview-list">
          {previews.map((track) => {
            const playing = isPlaying && currentTrack?.previewUrl === track.previewUrl
            return (
              <div
                key={track.trackId}
                className={`preview-row ${currentTrack?.previewUrl === track.previewUrl ? 'is-current' : ''}`}
              >
                <button
                  className="preview-play"
                  onClick={() => togglePlay(track)}
                  aria-label={`${playing ? 'Pause' : 'Play'} ${track.trackName}`}
                >
                  {playing ? <Pause size={13} /> : <Play size={13} />}
                </button>
                <span className="preview-copy">
                  <strong>{track.trackName}</strong>
                  <span>{track.collectionName}</span>
                </span>
                {track.trackViewUrl && (
                  <a
                    className="preview-link"
                    href={track.trackViewUrl}
                    target="_blank"
                    rel="noreferrer"
                    title="Open in Apple Music"
                  >
                    Apple Music <ExternalLink size={10} />
                  </a>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="preview-empty">No audio previews available</div>
      )}
    </div>
  )
}

/** Control bar pinned to the bottom of the artist panel. */
export function MusicControlBar({ player, bandName }: { player: PreviewPlayer; bandName: string }) {
  const {
    previews,
    currentTrack,
    isPlaying,
    currentTime,
    duration,
    muted,
    autoPlayEnabled,
    togglePlay,
    seek,
    toggleMute,
  } = player
  const track = currentTrack ?? previews[0]
  if (!track) return null
  const total = duration > 0 ? duration : 30

  return (
    <div className="music-bar" role="region" aria-label="Music controls">
      <button
        className="music-bar-play"
        onClick={() => togglePlay(track)}
        aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
      >
        {isPlaying ? <Pause size={15} /> : <Play size={15} />}
      </button>
      <div className="music-bar-main">
        <div className="music-bar-title">
          <strong>{track.trackName}</strong>
          {/* Same line as the title, so pausing never changes the bar's height. */}
          {autoPlayEnabled ? (
            <span>{bandName}</span>
          ) : (
            <span className="music-bar-note">Auto-play paused</span>
          )}
        </div>
        <div className="music-bar-progress">
          <span>{formatTime(currentTime)}</span>
          <input
            type="range"
            min={0}
            max={total}
            step={0.1}
            value={Math.min(currentTime, total)}
            onChange={(event) => seek(Number(event.target.value))}
            aria-label="Seek within preview"
            style={{ ['--progress' as string]: `${(Math.min(currentTime, total) / total) * 100}%` }}
          />
          <span>{formatTime(total)}</span>
        </div>
      </div>
      <button
        className="music-bar-mute"
        onClick={toggleMute}
        aria-label={muted ? 'Unmute' : 'Mute'}
      >
        {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
      </button>
    </div>
  )
}
