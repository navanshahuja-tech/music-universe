import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Pause, Play, RotateCw } from 'lucide-react'
import { AppleMusicIcon } from './AppleMusicIcon'
import { YouTubeIcon } from './YouTubeIcon'
import { youTubeSearchUrl } from './lib/youtube'
import { countryFlag } from './places'
import { fetchSongPreview, type TrackPreview } from './lib/itunes'
import type { PreviewPlayer } from './lib/usePreviewPlayer'
import type { LiveShow, LiveSong, LiveState } from './lib/useLiveData'

const SETLIST_FM = 'https://www.setlist.fm'

/** "2026-11-20" → "20 Nov 2026" (UTC, so the date never shifts by a day). */
function formatDate(iso: string | null, withYear = true): string {
  if (!iso) return 'Date unknown'
  const date = new Date(`${iso}T00:00:00Z`)
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  })
}

/** "Mar–Nov 2026", or "Nov 2025–Mar 2026" across years. */
function formatRange(from: string | null, to: string | null): string {
  if (!from || !to) return ''
  const month = (iso: string, year: boolean) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
      month: 'short',
      ...(year ? { year: 'numeric' } : {}),
      timeZone: 'UTC',
    })
  if (from.slice(0, 7) === to.slice(0, 7)) return month(to, true)
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return `${month(from, !sameYear)}–${month(to, true)}`
}

type SongPreviewState = 'searching' | 'none' | TrackPreview

function ShowRow({ show, upcoming = false }: { show: LiveShow; upcoming?: boolean }) {
  const place = [show.city, show.country].filter(Boolean).join(', ')
  const empty = !upcoming && show.songs === 0
  const content = (
    <>
      <span className="live-show-date">{formatDate(show.date)}</span>
      <span className="live-show-copy">
        <strong>{show.venue}</strong>
        <span>
          {show.countryCode && countryFlag(show.countryCode) && (
            <span aria-hidden="true">{countryFlag(show.countryCode)} </span>
          )}
          {place}
          {show.tour ? ` · ${show.tour}` : ''}
        </span>
      </span>
      <span className="live-show-songs">
        {upcoming
          ? ''
          : empty
            ? 'setlist not yet added'
            : `${show.songs} ${show.songs === 1 ? 'song' : 'songs'}`}
      </span>
    </>
  )
  return show.url ? (
    <a
      className={`live-show ${empty ? 'is-empty' : ''}`}
      href={show.url}
      target="_blank"
      rel="noopener noreferrer"
    >
      {content}
    </a>
  ) : (
    <div className={`live-show ${empty ? 'is-empty' : ''}`}>{content}</div>
  )
}

/** Apple Music link for a song: the matched track once a preview was found, else a search. */
function appleMusicLink(bandName: string, songName: string, track: TrackPreview | null): string {
  if (track?.trackViewUrl) return track.trackViewUrl
  return `https://music.apple.com/search?term=${encodeURIComponent(`${bandName} ${songName}`)}`
}

function SongRow({
  bandName,
  song,
  sampleSize,
  preview,
  player,
  onPlay,
}: {
  bandName: string
  song: LiveSong
  sampleSize: number
  preview: SongPreviewState | undefined
  player: PreviewPlayer
  onPlay: () => void
}) {
  const share = sampleSize ? Math.round((song.count / sampleSize) * 100) : 0
  const track = preview && typeof preview === 'object' ? preview : null
  const appleMusicUrl = appleMusicLink(bandName, song.name, track)
  const playing = Boolean(track && player.isPlaying && player.currentTrack?.previewUrl === track.previewUrl)
  return (
    <div className="live-song">
      {preview === 'none' ? (
        <span className="live-song-play is-none" title="No preview found">
          –
        </span>
      ) : (
        <button
          className="live-song-play"
          onClick={onPlay}
          disabled={preview === 'searching'}
          aria-label={`${playing ? 'Pause' : 'Play'} a preview of ${song.name}`}
        >
          {playing ? <Pause size={12} /> : <Play size={12} />}
        </button>
      )}
      <span className="live-song-copy">
        <strong>
          <a
            className="live-song-link"
            href={appleMusicUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={`Open ${song.name} in Apple Music`}
          >
            {song.name}
          </a>
          {song.cover && (
            <span className="live-cover" title={song.coverOf ? `Cover of ${song.coverOf}` : 'Cover'}>
              cover
            </span>
          )}
        </strong>
        <span className="live-song-bar" aria-hidden="true">
          <i style={{ width: `${share}%` }} />
        </span>
      </span>
      <span className="live-song-count">
        {song.count} of {sampleSize} <i>({share}%)</i>
      </span>
      <span className="live-song-links">
        <a
          className="live-song-link-icon live-song-am"
          href={appleMusicUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open ${song.name} in Apple Music`}
          title={`Open ${song.name} in Apple Music`}
        >
          <AppleMusicIcon size={14} />
        </a>
        <a
          className="live-song-link-icon live-song-yt"
          href={youTubeSearchUrl(bandName, song.name)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Search YouTube for ${song.name}`}
          title={`Search YouTube for ${song.name}`}
        >
          <YouTubeIcon size={14} />
        </a>
      </span>
    </div>
  )
}

/** The artist panel's Live tab: recent concerts and most-played songs (setlist.fm). */
export function LivePanel({
  bandName,
  state,
  onRetry,
  player,
}: {
  bandName: string
  state: LiveState
  onRetry: () => void
  player: PreviewPlayer
}) {
  // Keyed by artist in App, so this resets when another artist is selected.
  const [previews, setPreviews] = useState<Record<string, SongPreviewState>>({})
  // Aborted when the panel closes or another artist is shown, so a lookup that
  // finishes late never starts a song nobody can see or stop.
  const lookupsRef = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    lookupsRef.current = controller
    return () => controller.abort()
  }, [])

  const playSong = async (song: LiveSong) => {
    const known = previews[song.name]
    if (known && typeof known === 'object') {
      player.togglePlay(known, 'live')
      return
    }
    if (known) return
    const signal = lookupsRef.current?.signal
    if (!signal || signal.aborted) return
    // iOS only lets audio start inside the tap; unlock it before the lookup.
    player.primeAudio()
    setPreviews((current) => ({ ...current, [song.name]: 'searching' }))
    const found = await fetchSongPreview(bandName, song.name, signal).catch(() => null)
    if (signal.aborted) return
    setPreviews((current) => ({ ...current, [song.name]: found ?? 'none' }))
    if (found) player.togglePlay(found, 'live')
  }

  const attribution = (
    <div className="live-attribution">
      Concert data from{' '}
      <a href={SETLIST_FM} target="_blank" rel="noopener noreferrer">
        setlist.fm
      </a>
    </div>
  )

  if (state.status === 'idle' || state.status === 'loading') {
    return (
      <div className="live-panel" aria-busy="true">
        <div className="live-skeleton" role="status" aria-label="Loading concerts">
          {[0, 1, 2, 3].map((index) => (
            <span key={index} />
          ))}
        </div>
      </div>
    )
  }

  if (state.status === 'error') {
    return (
      <div className="live-panel">
        <div className="live-message" role="alert">
          <p>Concert data is unavailable right now.</p>
          <button className="live-retry" onClick={onRetry}>
            <RotateCw size={12} />
            Retry
          </button>
        </div>
        {attribution}
      </div>
    )
  }

  const data = state.data
  if (data.status === 'empty') {
    return (
      <div className="live-panel">
        <div className="live-message">
          <p>No concerts on setlist.fm yet.</p>
          <a href={`${SETLIST_FM}/addsetlist.html`} target="_blank" rel="noopener noreferrer">
            Add a setlist on setlist.fm <ExternalLink size={10} />
          </a>
        </div>
        {attribution}
      </div>
    )
  }

  return (
    <div className="live-panel">
      {data.upcoming.length > 0 && (
        <div className="detail-section live-section">
          <div className="section-title">
            <span>UPCOMING SHOWS</span>
          </div>
          <div className="live-show-list">
            {data.upcoming.map((show, index) => (
              <ShowRow key={`${show.url ?? index}`} show={show} upcoming />
            ))}
          </div>
        </div>
      )}

      <div className="detail-section live-section">
        <div className="section-title">
          <span>RECENT CONCERTS</span>
          <span>{Math.min(10, data.recent.length)} LATEST</span>
        </div>
        <div className="live-show-list">
          {data.recent.map((show, index) => (
            <ShowRow key={`${show.url ?? index}`} show={show} />
          ))}
        </div>
      </div>

      <div className="detail-section live-section">
        <div className="section-title">
          <span>MOST PLAYED</span>
          <span>{data.topSongs.length ? 'TAP ▶ FOR A PREVIEW' : ''}</span>
        </div>
        {data.topSongs.length ? (
          <div className="live-song-list">
            {data.topSongs.map((song) => (
              <SongRow
                key={song.name}
                bandName={bandName}
                song={song}
                sampleSize={data.sampleSize}
                preview={previews[song.name]}
                player={player}
                onPlay={() => void playSong(song)}
              />
            ))}
          </div>
        ) : (
          <div className="preview-empty">No setlists with songs yet.</div>
        )}
        <div className="live-footnote">
          {data.sampleSize > 0 && (
            <span>
              Based on the last {data.sampleSize} {data.sampleSize === 1 ? 'show' : 'shows'}
              {formatRange(data.from, data.to) ? ` (${formatRange(data.from, data.to)})` : ''}
            </span>
          )}
          {data.statsUrl && (
            <a href={data.statsUrl} target="_blank" rel="noopener noreferrer">
              Full statistics on setlist.fm <ExternalLink size={10} />
            </a>
          )}
        </div>
      </div>
      {attribution}
    </div>
  )
}
