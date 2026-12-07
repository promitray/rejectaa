/** The tools beside the upload form on the desk. This is how they are reached; the header has no tool tabs. */
import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

// Each description is short enough to stay on one line.
const TOOLS = [
  {
    to: '/calibrate',
    name: 'Voice Calibrator',
    line: 'Rewrite a section in your journal’s style.',
    tone: 'bg-lav-bg text-primary-700',
    icon: 'M4 8h10M18 8h2M4 16h2M10 16h10M14 8a2 2 0 1 0 4 0 2 2 0 0 0-4 0ZM6 16a2 2 0 1 0 4 0 2 2 0 0 0-4 0Z',
  },
  {
    to: '/heatmap',
    name: 'Writing Signals Heatmap',
    line: 'Find sentences that read as formulaic.',
    tone: 'bg-red-50 text-red-600',
    icon: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  },
  {
    to: '/forge',
    name: 'Abstract Forge',
    line: 'Get three versions of your abstract.',
    tone: 'bg-amber-50 text-amber-600',
    icon: 'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 8h8M8 12h8M8 16h5',
  },
  {
    to: '/rebuttal',
    name: 'Rebuttal Writer',
    line: 'Draft replies to reviewer comments.',
    tone: 'bg-green-50 text-green-600',
    icon: 'M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5ZM9 10h7M9 14h4',
  },
  {
    to: '/authors',
    name: 'Author Analysis',
    line: 'See your authors’ publication records.',
    tone: 'bg-lav-bg text-plum',
    icon: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7M18 14.5a7 7 0 0 1 4 6.5',
  },
  {
    to: '/profile',
    name: 'Professor Profile',
    line: 'Your research record, updated weekly.',
    tone: 'bg-orange-50 text-coral-dark',
    icon: 'M4 20V10M10 20V4M16 20v-7M22 20H2M16 9l3-3 3 3',
  },
]

export default function ToolCards(): ReactElement {
  return (
    // On a wide screen the column is as tall as the form, and the cards share that height equally.
    <nav aria-label="Tools" className="flex min-w-0 flex-col gap-3">
      {TOOLS.map((tool) => (
        <Link
          key={tool.to}
          to={tool.to}
          className="card group relative flex flex-1 items-center gap-4 overflow-hidden px-5 py-4 shadow-[0_10px_26px_-22px_rgba(50,30,70,0.45)] transition hover:-translate-y-0.5 hover:border-lav hover:shadow-[0_18px_34px_-22px_rgba(50,30,70,0.55)] motion-reduce:transform-none"
        >
          {/* the accent that appears under the pointer */}
          <span className="absolute inset-y-0 left-0 w-1 bg-primary-700 opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" />
          <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-[14px] ${tool.tone}`}>
            <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={tool.icon} />
            </svg>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-serif text-[17px] font-semibold leading-snug">{tool.name}</span>
            <span className="mt-1 block truncate text-[13px] text-gray-500" title={tool.line}>
              {tool.line}
            </span>
          </span>
          <span
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-paper text-primary-700 transition group-hover:bg-plum group-hover:text-white"
            aria-hidden="true"
          >
            →
          </span>
        </Link>
      ))}
    </nav>
  )
}
