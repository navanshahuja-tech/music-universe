import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'

type AboutPanelProps = {
  onClose: () => void
  /** Re-opens the short first-visit intro. */
  onShowGuide?: () => void
}

/** What the map is for, how to use it and how to read it. */
export function AboutPanel({ onClose, onShowGuide }: AboutPanelProps) {
  const closeRef = useRef<HTMLButtonElement>(null)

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
        className="about-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="about-header">
          <div>
            <span className="about-kicker">ABOUT THIS MAP</span>
            <h2 id="about-title">What you can do here</h2>
          </div>
          <button ref={closeRef} className="panel-close" aria-label="Close" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="about-body">
          {onShowGuide && (
            <p className="about-guide">
              New here?{' '}
              <button className="welcome-link" onClick={onShowGuide}>
                Show the tutorial
              </button>
            </p>
          )}
          <section>
            <h3>Why use it</h3>
            <ul>
              <li>
                <b>Explore the genres you love</b>, down to subgenres, and discover the artists
                that sound like the ones you already know.
              </li>
              <li>
                <b>Mark your favourites</b> and find your <b>taste centre</b>: where your taste
                sits on the map and who lives nearby.
              </li>
              <li>
                <b>Plan festivals</b>: see who is announced for the big 2027 festivals and
                discover the acts you don’t know yet.
              </li>
              <li>
                <b>See what artists play live</b>: upcoming shows, recent concerts with full
                setlists and their most-played songs.
              </li>
              <li>
                <b>Listen as you go</b>: 30-second previews of top songs and setlist songs,
                with links to Apple Music and YouTube for each, to build your playlists.
              </li>
            </ul>
          </section>

          <section>
            <h3>Reading the map</h3>
            <ul>
              <li>
                <b>Every dot is an artist.</b>
              </li>
              <li>
                <b>Close together = similar sound.</b> Neighbourhoods are scenes: wander
                around an artist you like to find more. Directions mean nothing: left,
                right, up and down aren’t genres or moods.
              </li>
              <li>
                <b>Colour</b> is the genre family (Metal, Rock, Hip Hop…).
              </li>
              <li>
                <b>Size</b> is how big the artist is within their own genre: <b>Legend</b>{' '}
                (top 2%), <b>Established</b>, <b>Known</b>, <b>Cult</b> and{' '}
                <b>Underground</b> (smallest dots).
              </li>
              <li>
                <b>Lines</b> from a selected artist go to their 5 most similar artists.
              </li>
              <li>
                <b>The 3D globe</b> is the same map wrapped around a sphere. Each genre’s
                legends float above it, underground artists sit on its surface, and dots
                fade toward the edge. Switch between 2D and 3D in the top bar.
              </li>
            </ul>
          </section>

          <section>
            <h3>Finding artists</h3>
            <ul>
              <li>
                <b>Search</b>: start typing a name and matches appear from the first letter.
              </li>
              <li>
                <b>Genres</b>: click a genre in the legend to show only that genre, or open it
                for its subgenres.
              </li>
              <li>
                <b>Fame &amp; Era</b>: show only legends or underground acts, or artists from a
                decade. Combine them: “Underground + 2020s+” finds genuinely new acts.
              </li>
              <li>
                <b>Explore</b>: filter by region and country, by acts that are still active or
                have ended, and by bands, solo artists, orchestras and more.
              </li>
              <li>
                <b>Festivals 2027</b>: highlight a festival’s announced lineup on the map; acts
                that aren’t on the map are listed below it.
              </li>
            </ul>
          </section>

          <section>
            <h3>Favourites &amp; your taste centre</h3>
            <p>
              Sign in with Google and tap the <b>☆</b> next to an artist’s name to save them.
              Favourites get a gold ring on the map. Star at least 3 and the{' '}
              <b>Taste centre</b> shows where your taste sits, the artists closest to it,
              stretch picks from other genres, and a link to share it with friends.
            </p>
          </section>

          <section>
            <h3>Listening &amp; live</h3>
            <ul>
              <li>
                Opening an artist plays 30-second previews of their top songs; each one opens
                in Apple Music or YouTube, so you can add it to your playlists. If none are
                found, their most-played live songs are used.
              </li>
              <li>
                The <b>Live</b> tab lists upcoming shows and recent concerts, each opening its
                full setlist, and the songs the artist plays most, each with a <b>▶</b> to hear
                a preview and a YouTube link.
              </li>
            </ul>
          </section>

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
            (CC0). Concerts and setlists from{' '}
            <a href="https://www.setlist.fm" target="_blank" rel="noreferrer">
              setlist.fm
            </a>
            . Previews and artwork courtesy of Apple.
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
