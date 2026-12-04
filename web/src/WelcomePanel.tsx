import { useEffect, useRef, type ReactNode } from 'react'
import { Globe, MousePointerClick, Move, Search, SlidersHorizontal, X } from 'lucide-react'

type WelcomePanelProps = {
  onClose: () => void
  onOpenAbout: () => void
  isMobile: boolean
}

type Step = { icon: ReactNode; title: string; text: string }

/** Short first-visit intro: what the map is and how to use it. */
export function WelcomePanel({ onClose, onOpenAbout, isMobile }: WelcomePanelProps) {
  const startRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    // preventScroll: on phones the button sits below the fold, and scrolling to it
    // would hide the intro text at the top.
    startRef.current?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const steps: Step[] = [
    {
      icon: <Search size={16} />,
      title: 'Find an artist',
      text: 'Type a name in the search box to fly straight to them.',
    },
    {
      icon: <MousePointerClick size={16} />,
      title: isMobile ? 'Tap a dot' : 'Click a dot',
      text: 'See who the artist is, hear a 30-second preview and follow lines to their 5 most similar artists.',
    },
    {
      icon: <Move size={16} />,
      title: isMobile ? 'Drag and pinch' : 'Drag and scroll',
      text: isMobile
        ? 'Drag to move around and pinch to zoom in on a scene.'
        : 'Drag to move around and scroll to zoom in on a scene.',
    },
    {
      icon: <SlidersHorizontal size={16} />,
      title: 'Filter',
      text: isMobile
        ? 'Use the Filters button to show only a genre, fame level, era, country or festival lineup for 2027.'
        : 'Use the legend and Explore panels to show only a genre, fame level, era, country or festival lineup for 2027.',
    },
    {
      icon: <Globe size={16} />,
      title: 'Switch 2D / 3D',
      text: 'Use the toggle in the top bar to see the same map wrapped around a globe.',
    },
  ]

  return (
    <div className="about-backdrop" onMouseDown={onClose}>
      <div
        className="about-panel welcome-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        aria-describedby="welcome-pitch"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="about-header">
          <div>
            <span className="about-kicker">WELCOME</span>
            <h2 id="welcome-title">My Music Universe</h2>
          </div>
          <button className="panel-close" aria-label="Close" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="about-body">
          <p id="welcome-pitch" className="welcome-pitch">
            Every dot is an artist. Artists with similar sound sit close together. Explore
            and discover new music from neighborhood genres and scenes.
          </p>

          <section>
            <h3>How to use it</h3>
            <ol className="welcome-steps">
              {steps.map((step) => (
                <li key={step.title}>
                  <span className="welcome-step-icon" aria-hidden="true">
                    {step.icon}
                  </span>
                  <span>
                    <b>{step.title}.</b> {step.text}
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <div className="welcome-actions">
            <button ref={startRef} className="welcome-cta" onClick={onClose}>
              Start exploring
            </button>
            <button className="welcome-link" onClick={onOpenAbout}>
              How the map is built →
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
