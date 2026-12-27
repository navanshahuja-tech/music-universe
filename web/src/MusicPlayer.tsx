import { ExternalLink, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import type { PreviewPlayer } from './lib/usePreviewPlayer'
import { youTubeSearchUrl } from './lib/youtube'

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/**
 * "Top previews" list: skeleton while loading, up to 3 playable tracks, each with links
 * to Apple Music and a YouTube search.
 */
export function TopPreviews({
  player,
  bandName,
  bandId,
}: {
  player: PreviewPlayer
  bandName: string
  bandId: string
}) {
  const { previews, previewsLoading, previewsFailed, failedUrl, currentTrack, isPlaying, togglePlay, loadBand } =
    player
  return (
    <div className="detail-section">
      <div className="section-title">
        <span>{previews[0]?.fromLive ? 'MOST PLAYED LIVE' : 'TOP PREVIEWS'}</span>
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
                  {failedUrl === track.previewUrl ? (
                    <span role="status">Couldn’t play this. Tap ▶ to try again.</span>
                  ) : (
                    <span>{track.collectionName}</span>
                  )}
                </span>
                <span className="preview-links">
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
                  <a
                    className="preview-link"
                    href={youTubeSearchUrl(bandName, track.trackName)}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Search YouTube for ${track.trackName}`}
                  >
                    YouTube <ExternalLink size={10} />
                  </a>
                </span>
              </div>
            )
          })}
        </div>
      ) : previewsFailed ? (
        <div className="preview-empty" role="status">
          Couldn’t load the previews.{' '}
          <button className="text-retry" onClick={() => void loadBand(bandName, bandId)}>
            Try again
          </button>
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
