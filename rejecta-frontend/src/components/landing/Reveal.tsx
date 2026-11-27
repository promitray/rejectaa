import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'

/** The delay of one animated element, read by landing.css. */
export function delay(seconds: number): CSSProperties {
  return { '--d': `${seconds}s` } as CSSProperties
}

/** Fades its content in the first time it is scrolled into view, and starts the pictures inside it. */
export default function Reveal({
  children,
  className = '',
  after = 0,
}: {
  children: ReactNode
  className?: string
  /** Seconds to wait, so that neighbours arrive one after another. */
  after?: number
}): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)

  useEffect(() => {
    const node = ref.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setSeen(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        // Already scrolled past counts as seen: a jump to a later section must not leave blank space above it.
        if (entries.some((entry) => entry.isIntersecting || entry.boundingClientRect.bottom < 0)) {
          setSeen(true)
          observer.disconnect()
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={ref} className={`lp-reveal ${seen ? 'is-in' : ''} ${className}`} style={delay(after)}>
      {children}
    </div>
  )
}
