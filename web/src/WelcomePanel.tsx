import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useDialogFocus } from './lib/useDialogFocus'
import { useSwipeSteps } from './lib/useSwipeSteps'
import globeShot from './assets/tutorial/1-globe.webp'
import originsShot from './assets/tutorial/origins.webp'
import similarShot from './assets/tutorial/similar.webp'
import searchShot from './assets/tutorial/2-search.webp'
import favouriteShot from './assets/tutorial/3-favourite.webp'
import previewsShot from './assets/tutorial/4-previews.webp'
import liveShot from './assets/tutorial/5-live.webp'
import setlistShot from './assets/tutorial/6-setlist.webp'
import globePhone from './assets/tutorial/1-globe-mobile.webp'
import originsPhone from './assets/tutorial/origins-mobile.webp'
import similarPhone from './assets/tutorial/similar-mobile.webp'
import searchPhone from './assets/tutorial/2-search-mobile.webp'
import favouritePhone from './assets/tutorial/3-favourite-mobile.webp'
import previewsPhone from './assets/tutorial/4-previews-mobile.webp'
import livePhone from './assets/tutorial/5-live-mobile.webp'
import setlistPhone from './assets/tutorial/6-setlist-mobile.webp'

type WelcomePanelProps = {
  onClose: () => void
  onOpenAbout: () => void
  isMobile: boolean
  /** All the steps (from About) instead of the first visit's three. */
  full: boolean
}

const SHORT_STEPS = 3

/**
 * A screenshot of the map (made by tutorial/capture.e2e.ts) and its size in pixels.
 * Phones get shots of the phone layout, all 1170×879 (full iPhone resolution).
 */
type Shot = { src: string; width: number; height: number; alt: string }
type Step = { shot: Shot; title: string; text: ReactNode }

/** The tutorial: three steps on a first visit, all eight from About. */
export function WelcomePanel({ onClose, onOpenAbout, isMobile, full }: WelcomePanelProps) {
  // The step shown, the one it replaced while that slides away (null once it's gone), and
  // which way the last change went. The direction outlives the slide: dropping it at the
  // end would swap the page's animation and replay it, a flicker.
  const [page, setPage] = useState<{
    index: number
    from: number | null
    dir: 'next' | 'back' | null
  }>({ index: 0, from: null, dir: null })
  const index = page.index
  const nextRef = useRef<HTMLButtonElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const tap = isMobile ? 'Tap' : 'Click'
  const pick = (desktop: Shot, phone: string, phoneAlt = desktop.alt): Shot =>
    isMobile ? { src: phone, width: 1170, height: 879, alt: phoneAlt } : desktop

  // The first SHORT_STEPS are the whole first visit: find an artist, then others like them.
  const allSteps: Step[] = [
    {
      shot: pick(
        {
          src: globeShot,
          width: 1194,
          height: 720,
          alt: 'The globe of artists, coloured by genre',
        },
        globePhone,
      ),
      title: 'Every dot is an artist',
      text: (
        <>
          Colour shows the genre, size shows how big they are in it, and neighbours sound
          alike. {isMobile ? 'Drag and pinch' : 'Drag and scroll'} to turn and zoom the
          globe.
        </>
      ),
    },
    {
      shot: pick(
        {
          src: searchShot,
          width: 1152,
          height: 720,
          alt: 'The search box with “opeth” typed and Opeth, Progressive Metal, as the first match',
        },
        searchPhone,
      ),
      title: 'Search for your artist',
      text: (
        <>
          Start typing a name in the search box, like Opeth here: matches appear from the
          first letter. Pick one to fly straight to them.
        </>
      ),
    },
    {
      shot: pick(
        {
          src: similarShot,
          width: 1194,
          height: 720,
          alt: 'Opeth on the globe with lines to its 5 most similar artists, listed in the panel beside it',
        },
        similarPhone,
        'Opeth on the globe with lines to its most similar artists',
      ),
      title: 'Hear who sounds alike',
      text: (
        <>
          Lines lead to the 5 artists who sound most like yours. {tap} one to hear their top
          song, then carry on from there.
        </>
      ),
    },
    {
      shot: pick(
        {
          src: previewsShot,
          width: 1143,
          height: 492,
          alt: 'Top previews for Opeth with Ghost of Perdition playing in the player bar',
        },
        previewsPhone,
      ),
      title: 'Listen to their top songs',
      text: (
        <>
          Opening an artist plays 30-second previews of their top songs. {tap} any song to
          play it, or open it in Apple Music or YouTube to add it to your playlists.
        </>
      ),
    },
    {
      shot: pick(
        {
          src: favouriteShot,
          width: 1194,
          height: 720,
          alt: 'Opeth’s panel with a gold star next to the name, beside Opeth’s dot and lines to similar artists',
        },
        favouritePhone,
        'Opeth’s dot on the map above its panel, with a gold star next to the name',
      ),
      title: 'Mark your favourites',
      text: (
        <>
          {tap} the <b>☆</b> next to an artist’s name to save them (sign in with Google).
          Favourites get a gold ring on the map.
        </>
      ),
    },
    {
      shot: pick(
        {
          src: originsShot,
          width: 1194,
          height: 720,
          alt: 'The Origins globe zoomed in on Europe: artists in clouds around their home cities, with country names',
        },
        originsPhone,
      ),
      title: 'Two globes: Echoes and Origins',
      text: (
        <>
          The switch at the top turns the globe of similar sounds (<b>Echoes</b>) into a world
          map of where artists come from (<b>Origins</b>): each sits by their home city,
          grouped by genre. The compass keeps north up; {tap.toLowerCase()} it to turn freely.
        </>
      ),
    },
    {
      shot: pick(
        {
          src: liveShot,
          width: 711,
          height: 720,
          alt: 'Opeth’s Live tab listing recent concerts with dates, venues and song counts',
        },
        livePhone,
      ),
      title: 'Check concerts and setlists',
      text: (
        <>
          The <b>Live</b> tab shows upcoming shows and recent concerts with their full
          setlists. Use <b>Festivals 2027</b>, in Filters, to see who’s playing and plan your
          summer.
        </>
      ),
    },
    {
      shot: pick(
        {
          src: setlistShot,
          width: 852,
          height: 720,
          alt: 'Opeth’s most-played live songs, with The Grand Conjuration preview playing',
        },
        setlistPhone,
      ),
      title: 'Hear what they play live',
      text: (
        <>
          In the Live tab, the songs an artist plays most each have a <b>▶</b>: {tap.toLowerCase()} it
          to hear a preview of the song.
        </>
      ),
    },
  ]
  const steps = full ? allSteps : allSteps.slice(0, SHORT_STEPS)

  const panelRef = useRef<HTMLDivElement>(null)
  useDialogFocus(panelRef)
  const last = steps.length - 1
  const step = steps[index]
  const move = useCallback(
    (to: (current: number) => number) =>
      setPage((current) => {
        const next = Math.max(0, Math.min(last, to(current.index)))
        if (next === current.index) return current
        return { index: next, from: current.index, dir: next > current.index ? 'next' : 'back' }
      }),
    [last],
  )
  const go = useCallback((to: number) => move(() => to), [move])
  const settled = useCallback(() => setPage((current) => ({ ...current, from: null })), [])
  // Forward slides in from the right, back from the left.
  const slide = page.dir ? ` slide-${page.dir}` : ''
  const leaving = page.from === null ? null : steps[page.from]
  // Swiping right to left on a phone (or two fingers right on a trackpad) is Next.
  const swipe = useSwipeSteps((by) => move((current) => current + by))

  // Load the next step's screenshot ahead of time, so Next shows it at once.
  useEffect(() => {
    const next = steps[index + 1]
    if (next) new Image().src = next.shot.src
    // steps is rebuilt each render, but its images never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index])

  useEffect(() => {
    // Each step starts at its top (the card only scrolls on very short screens).
    if (bodyRef.current) bodyRef.current.scrollTop = 0
    // preventScroll: on phones scrolling to the button would hide the step's text.
    nextRef.current?.focus({ preventScroll: true })
  }, [index])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      else if (event.key === 'ArrowRight') move((current) => current + 1)
      else if (event.key === 'ArrowLeft') move((current) => current - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [move, onClose])

  return (
    <div className="about-backdrop" onMouseDown={onClose}>
      <div
        ref={panelRef}
        className="about-panel welcome-panel tutorial-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="about-header">
          <div>
            <span className="about-kicker">WELCOME TO MY MUSIC UNIVERSE</span>
            <span className="tutorial-count" aria-live="polite">
              Step {index + 1} of {steps.length}
            </span>
          </div>
          <div className="tutorial-header-actions">
            {index < last && (
              <button className="tutorial-skip" onClick={onClose}>
                Skip tutorial
              </button>
            )}
          </div>
        </div>

        <div className="about-body tutorial-body" ref={bodyRef} {...swipe}>
          <div className="tutorial-stage">
            {leaving && page.from !== null && (
              <span
                className={`tutorial-shot tutorial-shot-${page.from + 1} tutorial-leaving${slide}`}
                key={`out-${page.from}`}
                aria-hidden="true"
                onAnimationEnd={settled}
              >
                <img
                  src={leaving.shot.src}
                  width={leaving.shot.width}
                  height={leaving.shot.height}
                  alt=""
                />
              </span>
            )}
            <span className={`tutorial-shot tutorial-shot-${index + 1}${slide}`} key={index}>
              <img
                src={step.shot.src}
                width={step.shot.width}
                height={step.shot.height}
                alt={step.shot.alt}
                decoding="async"
              />
            </span>
            {index > 0 && (
              <button
                className="tutorial-arrow tutorial-arrow-prev"
                aria-label="Previous step"
                onClick={() => go(index - 1)}
              >
                <ChevronLeft size={20} />
              </button>
            )}
            {index < last && (
              <button
                className="tutorial-arrow tutorial-arrow-next"
                aria-label="Next step"
                onClick={() => go(index + 1)}
              >
                <ChevronRight size={20} />
              </button>
            )}
          </div>
          <div className="tutorial-steps">
            {leaving && page.from !== null && (
              <div
                className={`tutorial-step tutorial-leaving${slide}`}
                key={`out-${page.from}`}
                aria-hidden="true"
              >
                <h2>{leaving.title}</h2>
                <p>{leaving.text}</p>
              </div>
            )}
            <div className={`tutorial-step${slide}`} key={index}>
              <h2 id="welcome-title">{step.title}</h2>
              <p>{step.text}</p>
            </div>
          </div>

          <div className="tutorial-dots" role="group" aria-label="Tutorial steps">
            {steps.map((item, dot) => (
              <button
                key={item.title}
                className={dot === index ? 'active' : ''}
                aria-label={`Step ${dot + 1}: ${item.title}`}
                aria-current={dot === index ? 'step' : undefined}
                onClick={() => go(dot)}
              />
            ))}
          </div>

          <div className="tutorial-nav">
            {index > 0 ? (
              <button className="tutorial-back" onClick={() => go(index - 1)}>
                Back
              </button>
            ) : (
              <button className="welcome-link" onClick={onOpenAbout}>
                More about this map →
              </button>
            )}
            <button
              ref={nextRef}
              className="welcome-cta"
              onClick={() => (index === last ? onClose() : go(index + 1))}
            >
              {index === last ? 'Start exploring' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
