import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { useDialogFocus } from './lib/useDialogFocus'

type AboutPanelProps = {
  onClose: () => void
  /** Re-opens the short first-visit intro. */
  onShowGuide?: () => void
}

/** What the map is for in three lines; the details are folded until someone wants them. */
export function AboutPanel({ onClose, onShowGuide }: AboutPanelProps) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  useDialogFocus(panelRef)

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="about-backdrop" onMouseDown={onClose}>
      <div
        ref={panelRef}
        className="about-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="about-header">
          <h2 id="about-title">About this map</h2>
          <button ref={closeRef} className="panel-close" aria-label="Close" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="about-body">
          <ul className="about-lines">
            <li>
              <b>Find artists who sound alike.</b> Search for one you like: its most similar artists
              are joined to it by lines.
            </li>
            <li>
              <b>Hear them straight away.</b> Opening an artist plays 30-second previews of their
              top songs.
            </li>
            <li>
              <b>Keep the ones you love.</b> Sign in and tap the ☆ next to an artist’s name.
            </li>
          </ul>
          {onShowGuide && (
            <button className="about-guide" onClick={onShowGuide}>
              Show the tutorial
            </button>
          )}

          <details>
            <summary>How to read the map</summary>
            <ul>
              <li>
                <b>Every dot is an artist.</b> Its <b>colour</b> is the genre family (Metal, Rock,
                Hip Hop…).
              </li>
              <li>
                <b>Size</b> is how big the artist is within their own genre: <b>Legend</b>{' '}
                (top 2%), <b>Established</b>, <b>Known</b>, <b>Cult</b> and{' '}
                <b>Underground</b> (smallest dots).
              </li>
              <li>
                <b>Lines</b> from a selected artist go to their 5 most similar artists.
              </li>
            </ul>
          </details>

          <details>
            <summary>Two globes: Echoes and Origins</summary>
            <ul>
              <li>
                <b>The switch</b> at the top turns one globe into the other. The artist you’ve
                selected stays in view, if they’re on both.
              </li>
              <li>
                <b>Echoes</b> is the globe of sound: close together means a similar sound.
                Directions mean nothing: left, right, up and down aren’t genres or moods. Each
                genre’s legends float above the globe, and underground artists sit on its surface.
              </li>
              <li>
                <b>Origins</b> is the world map: each artist sits by their home city, where the
                band formed or the artist was born. A city’s artists form a small cloud,
                grouped by genre, and bigger music cities get bigger clouds. Artists whose
                home city is in another country sit by their own country instead, just below
                its name.
              </li>
              <li>
                Artists with no known home city (about 4 in 10) aren’t on Origins, but every
                artist is on Echoes. On Origins, lines go only to similar artists who are on it
                too.
              </li>
              <li>
                <b>Compass</b> (on Origins, top right): the globe turns with north up. Click the
                compass to turn it freely (on a touch screen, a two-finger twist turns it too), and again to
                straighten it: north up, with the equator across the middle.
              </li>
            </ul>
          </details>

          <details>
            <summary>Genres, filters and favourites</summary>
            <ul>
              <li>
                <b>Genres</b>: click a genre to show only that genre, and again to show them all.
                Its subgenres are in <b>Filters</b>, with the filters below.
              </li>
              <li>
                <b>Country &amp; type</b>: filter by region and country, by acts that are still active or
                have ended, and by bands, solo artists, orchestras and more.
              </li>
              <li>
                <b>Fame &amp; era</b>: show only legends or underground acts, or artists from a
                decade. Combine them: “Underground + 2020s+” finds genuinely new acts.
              </li>
              <li>
                <b>Festivals 2027</b>: highlight a festival’s announced lineup on the map; acts
                that aren’t on the map are listed below it.
              </li>
              <li>
                <b>Favourites</b> get a gold ring on the map. Click <b>Favourites</b> with the
                genres to show only them.
              </li>
            </ul>
          </details>

          <details>
            <summary>Songs and concerts</summary>
            <ul>
              <li>
                Each top song opens in Apple Music or YouTube, so you can add it to your
                playlists. If none are found, their most-played live songs are used.
              </li>
              <li>
                The <b>Live</b> tab lists upcoming shows and recent concerts, each opening its
                full setlist, and the songs the artist plays most, each with a <b>▶</b> to hear
                a preview.
              </li>
            </ul>
          </details>

          <p className="about-owner">
            Made by <strong>Navansh Ahuja</strong>
          </p>

          <p className="about-source">
            Artist data from{' '}
            <a href="https://musicbrainz.org" target="_blank" rel="noreferrer">
              MusicBrainz
            </a>{' '}
            (CC0; tags and ratings CC BY-NC-SA 3.0) and{' '}
            <a href="https://data.discogs.com" target="_blank" rel="noreferrer">
              Discogs
            </a>{' '}
            (CC0). Home cities from MusicBrainz and{' '}
            <a href="https://www.wikidata.org" target="_blank" rel="noreferrer">
              Wikidata
            </a>{' '}
            (CC0); world map from{' '}
            <a href="https://www.naturalearthdata.com" target="_blank" rel="noreferrer">
              Natural Earth
            </a>{' '}
            (public domain), with borders as officially shown in India. Concerts and setlists
            from{' '}
            <a href="https://www.setlist.fm" target="_blank" rel="noreferrer">
              setlist.fm
            </a>
            . Previews and artwork courtesy of Apple.
          </p>

          <p className="about-source">
            <a href="/genres">Browse artists by genre</a>: the best-known artists of 100 genres.
          </p>

          <p className="about-source">
            <a href="/privacy.html">Privacy policy</a>: what is stored if you sign in to save
            favourites.
          </p>
        </div>
      </div>
    </div>
  )
}
