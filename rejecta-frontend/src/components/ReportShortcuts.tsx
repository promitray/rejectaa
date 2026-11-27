/** The bar at the top of the report: one button for each part, which opens it and brings it into view. */
import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'

/** Sent to a report panel so that a shortcut never lands on a closed one. */
export const OPEN_PANEL_EVENT = 'rejecta:open-panel'

/** The height of the navigation bar and this bar together: a part counts as current once it reaches this line. */
const READING_LINE = 150

export interface Shortcut {
  id: string
  label: string
}

export default function ReportShortcuts({ items }: { items: Shortcut[] }): ReactElement {
  const [current, setCurrent] = useState(items[0]?.id)
  // The part just asked for. The last parts of a page may never reach the reading line, so the click decides.
  const asked = useRef<{ id: string; until: number } | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  const ids = items.map((item) => item.id).join(' ')

  useEffect(() => {
    const update = (): void => {
      const page = document.documentElement
      const atEnd = window.innerHeight + window.scrollY >= page.scrollHeight - 4
      if (asked.current && (Date.now() < asked.current.until || atEnd)) {
        setCurrent(asked.current.id)
        return
      }
      asked.current = null
      let found = ids.split(' ')[0]
      for (const id of ids.split(' ')) {
        const node = document.getElementById(id)
        if (node && node.getBoundingClientRect().top <= READING_LINE) found = id
      }
      setCurrent(found)
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    return () => window.removeEventListener('scroll', update)
  }, [ids])

  // On a narrow screen the bar scrolls sideways: keep the current button in it. The page itself is not moved.
  useEffect(() => {
    const strip = bar.current
    const button = strip?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!strip || !button) return
    strip.scrollTo({ left: button.offsetLeft - (strip.clientWidth - button.clientWidth) / 2, behavior: 'smooth' })
  }, [current])

  const jump = (id: string): void => {
    asked.current = { id, until: Date.now() + 1000 }
    setCurrent(id)
    window.dispatchEvent(new CustomEvent(OPEN_PANEL_EVENT, { detail: id }))
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <nav
      aria-label="Report sections"
      className="sticky top-[61px] z-30 -mx-4 mb-5 border-b border-gray-200 bg-paper/95 px-4 py-2.5 backdrop-blur sm:-mx-6 sm:px-6 print:hidden"
    >
      <div ref={bar} className="relative flex gap-2 overflow-x-auto lg:flex-wrap">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => jump(item.id)}
            aria-current={current === item.id}
            className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition ${
              current === item.id
                ? 'border-plum bg-plum text-white'
                : 'border-gray-200 bg-white text-gray-600 hover:border-lav hover:text-primary-700'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
    </nav>
  )
}
