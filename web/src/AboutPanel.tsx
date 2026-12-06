import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'

type AboutPanelProps = {
  onClose: () => void
  /** Re-opens the short first-visit intro. */
  onShowGuide?: () => void
}

/** Plain-language explanation of how the map is built and how to read it. */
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
            <h2 id="about-title">How the universe is drawn</h2>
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
                Show the quick guide
              </button>
            </p>
          )}
          <section>
            <h3>Where an artist sits</h3>
            <p>
              Position comes from one thing only: <b>tags</b>, genres such as “thrash
              metal”, “bhangra” or “shoegaze”. They come from what MusicBrainz listeners have
              given each artist and their albums, and from the genres and styles Discogs files
              their releases under. No audio, sales or streaming data is used.
            </p>
            <ol>
              <li>
                Each artist’s tags become a profile. The artist’s own tags count most, album
                and Discogs tags fill the gaps. Curated genres count more, while
                non-musical tags (“british”, “female vocalist”), spam and self-name tags
                count less or are removed.
              </li>
              <li>
                Rare tags carry more weight than common ones: sharing “shoegaze” says more
                than sharing “rock”.
              </li>
              <li>Every artist is compared with every other, and its 15 closest matches are found.</li>
              <li>
                A layout algorithm (UMAP) pulls each artist towards those matches and pushes
                unrelated ones apart, until similar scenes settle into clusters.
              </li>
            </ol>
          </section>

          <section>
            <h3>How to read it</h3>
            <ul>
              <li>
                <b>Close together = similar sound tags.</b> This is the most reliable thing
                the map shows.
              </li>
              <li>
                <b>Directions mean nothing.</b> Left, right, up or down are not genres or
                moods, and distances between far-apart clusters are only rough.
              </li>
              <li>
                <b>Colour</b> is the genre family (Metal, Rock, Hip Hop…). The legend can
                isolate a family or one of its subgenres.
              </li>
              <li>
                <b>Size</b> is how big the artist is within its own genre, from underground
                (small) to legend (large). Popularity is a spam-filtered count of
                MusicBrainz tag and rating votes, so “underground” means few listeners have
                tagged the artist, not necessarily that it is new.
              </li>
              <li>
                <b>Lines</b> from a selected artist go to its 5 most similar artists,
                measured on the full tag profiles rather than on the map.
              </li>
            </ul>
          </section>

          <section>
            <h3>The 3D globe</h3>
            <p>
              The globe is the same map wrapped around a sphere: the centre of the flat map
              faces you and its edges meet at the back, so neighbourhoods are identical in
              both views. Each genre’s legends float above the globe and underground artists
              stay on its surface.
            </p>
          </section>

          <section>
            <h3>Fame &amp; Era</h3>
            <p>
              <b>Fame</b> ranks each artist within its own genre by spam-filtered MusicBrainz
              tag and rating votes: <b>Legend</b> (top 2%), <b>Established</b> (top 2–15%),{' '}
              <b>Known</b> (15–40%), <b>Cult</b> (40–70%) and <b>Underground</b> (bottom 30%).
              It measures how widely an artist is tagged, not sales or streams.
            </p>
            <p>
              <b>Era</b> is when the act started: the formation year for bands, and for
              solo artists an estimate of birth year + 20 (MusicBrainz stores birth years).
              About a third of artists have no year and appear as <b>Unknown</b>. The two
              filters combine with each other and with genres or festivals, so
              “Underground + 2020s+” shows genuinely new acts.
            </p>
          </section>

          <section>
            <h3>Explore</h3>
            <p>
              The <b>Explore</b> panel filters by where artists are from (region, then
              country), whether they are still <b>active</b> or have <b>ended</b> (a band that
              split up, or an artist who has died), and the kind of act (bands, solo artists,
              orchestras &amp; choirs, virtual acts and characters). Country and type come from
              MusicBrainz; 13% of artists have no country.
            </p>
          </section>

          <section>
            <h3>Festivals</h3>
            <p>
              The <b>Festivals</b> list in the legend highlights the acts announced for the
              2027 editions of six major European metal festivals. Lineups are collected
              from each festival’s official line-up page (the card shows the date) and can
              lag behind new announcements. Acts that aren’t among the map’s artists
              are listed as “not on the map”.
            </p>
          </section>

          <section>
            <h3>Audio previews</h3>
            <p>
              Selecting an artist plays a 30-second preview of its top tracks, with album
              artwork. Audio previews and artwork are courtesy of Apple (iTunes Search API);
              each track links to Apple Music. Pausing turns auto-play off for the next
              artists you select, and pressing Play turns it back on. When iTunes finds no
              tracks under an artist's name, the songs they play most often live (from
              setlist.fm) are tried instead. Some artists still have no previews.
            </p>
          </section>

          <section>
            <h3>Limits</h3>
            <ul>
              <li>
                A flat map can’t keep every relationship. On average about 4 in 10 of an
                artist’s closest matches are among its 15 nearest dots.
              </li>
              <li>
                Artists spanning many styles get pulled several ways and can land between
                scenes. Their lines show where their closest matches really are.
              </li>
              <li>
                Positions are only as good as the tags: artists with only a few tags, or
                unusual ones, are placed less reliably.
              </li>
              <li>
                Only artists with at least 3 genre tags are included, the 155,000 most popular
                of them, so every dot has enough to be placed by. Test
                entries, things that aren’t music (such as rain-sound channels, audiobooks
                and politicians’ speeches) and white-power hate music are left out.
              </li>
            </ul>
          </section>

          <p className="about-owner">
            Made by <strong>Navansh Ahuja</strong>
          </p>

          <p className="about-source">
            Data from{' '}
            <a href="https://musicbrainz.org" target="_blank" rel="noreferrer">
              MusicBrainz
            </a>
            : core artist data CC0; tags and ratings CC BY-NC-SA 3.0. Release genres and
            styles from{' '}
            <a href="https://data.discogs.com" target="_blank" rel="noreferrer">
              Discogs
            </a>{' '}
            data dumps (CC0). Built with TF-IDF tag
            profiles, exact cosine neighbours and UMAP.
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
