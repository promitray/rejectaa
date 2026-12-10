/** Page headings in the Rejecta design, shared by the landing page, the desk and the tool pages. */
import type { ReactElement, ReactNode } from 'react'

export function Eyebrow({ children }: { children: ReactNode }): ReactElement {
  return <p className="eyebrow">{children}</p>
}

/** The short heading above a working page. The landing page is where each tool is explained at length. */
export function ToolHeader({ name, headline, summary }: { name: string; headline: string; summary?: string }): ReactElement {
  return (
    <header className="mb-6">
      <Eyebrow>{name}</Eyebrow>
      <h1 className="mt-1 font-serif text-2xl font-semibold sm:text-[28px]">{headline}</h1>
      {summary ? <p className="mt-1 max-w-2xl text-sm text-gray-600">{summary}</p> : null}
    </header>
  )
}
