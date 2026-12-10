/** The small "i" beside a section: where its information comes from, when it was fetched, and how far to trust it. */
import type { ReactElement } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import type { SourceRef } from '../../professors/research'

const KIND: Record<SourceRef['kind'], string> = {
  self_reported: 'Self-reported by the researcher',
  indexed: 'Public research index',
  derived: 'Calculated by Rejecta from public records',
}
const CONFIDENCE: Record<SourceRef['confidence'], string> = { high: 'High', medium: 'Medium', low: 'Low' }

export default function SourceInfo({ sources, label = 'Where this comes from' }: { sources: SourceRef[]; label?: string }): ReactElement | null {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent): void => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  if (sources.length === 0) return null
  return (
    <span ref={ref} className="relative inline-flex align-middle">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={label}
        title={label}
        className="grid h-5 w-5 place-items-center rounded-full border border-gray-300 font-serif text-[11px] italic text-gray-500 hover:border-primary-700 hover:text-primary-700"
      >
        i
      </button>
      {open ? (
        <span
          id={panelId}
          role="dialog"
          aria-label={label}
          className="absolute right-0 top-7 z-30 w-72 rounded-xl border border-gray-200 bg-white p-3 text-left text-xs font-normal normal-case tracking-normal text-gray-700 shadow-lg"
        >
          <span className="block font-semibold text-gray-900">{label}</span>
          {sources.map((source, index) => (
            <span key={`${source.name}-${index}`} className="mt-2 block border-t border-gray-100 pt-2 first-of-type:border-0">
              <span className="block font-semibold text-gray-900">{source.name}</span>
              <span className="block text-gray-600">{KIND[source.kind]}</span>
              {source.note ? <span className="mt-0.5 block text-gray-500">{source.note}</span> : null}
              <span className="mt-1 block text-gray-500">
                Retrieved {new Date(source.retrieved_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                {' · '}Confidence {CONFIDENCE[source.confidence]}
              </span>
              {source.url ? (
                <a href={source.url} target="_blank" rel="noreferrer noopener" className="mt-1 inline-block font-semibold text-primary-700 hover:underline">
                  View record ↗
                </a>
              ) : null}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  )
}
