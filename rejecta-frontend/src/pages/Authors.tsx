/** Author Analysis: each author's publication record and the team's (ORCID and OpenAlex), and Google Scholar figures. */
import type { ReactElement } from 'react'
import { lazy, Suspense, useState } from 'react'
import { normaliseOrcid, normaliseScholarId } from '../authors/ids'
import { useAuthorProfiles } from '../authors/useAuthorProfiles'
import { useScholarProfiles } from '../authors/useScholarProfiles'
import AuthorsEditor from '../components/AuthorsEditor'
import { ToolHeader } from '../components/design'
import ScholarRecord from '../components/ScholarRecord'
import { useRejectaStore } from '../store'

// Charts pull in Recharts, so they load only once an author has been entered.
const AuthorInsights = lazy(() => import('../components/AuthorInsights'))

export default function Authors(): ReactElement {
  const authors = useRejectaStore((state) => state.authors)
  const setAuthors = useRejectaStore((state) => state.setAuthors)
  const { states, busy, lookup } = useAuthorProfiles()
  const scholar = useScholarProfiles()
  const [error, setError] = useState<string | null>(null)
  // The record appears after "Analyse authors" has been pressed at least once.
  const showInsights = Object.keys(states).length > 0

  // One card for each Scholar id that has been looked up, in the order of the form.
  const scholarRows = authors
    .map((author) => ({ id: normaliseScholarId(author.scholarId), name: author.name.trim() }))
    .filter((row, index, rows): row is { id: string; name: string } =>
      Boolean(row.id && scholar.states[row.id]) && rows.findIndex((other) => other.id === row.id) === index,
    )

  // An ORCID record with nothing in it adds nothing once the same author's Scholar figures are on the page.
  const looked = authors.flatMap((author) => {
    const orcid = normaliseOrcid(author.orcid)
    return orcid && states[orcid] ? [{ state: states[orcid], scholarId: normaliseScholarId(author.scholarId) }] : []
  })
  const coveredByScholar =
    looked.length > 0 &&
    looked.every(({ state, scholarId }) => {
      const figures = scholarId ? scholar.states[scholarId] : undefined
      return (
        state.status === 'ok' &&
        state.data.profile?.has_publications === false &&
        figures?.status === 'ok' &&
        Boolean(figures.data.profile)
      )
    })

  function analyse(): void {
    const valid = authors.flatMap((author) => normaliseOrcid(author.orcid) ?? [])
    const scholarIds = authors.flatMap((author) => normaliseScholarId(author.scholarId) ?? [])
    if (valid.length === 0 && scholarIds.length === 0) {
      setError('Enter at least one valid ORCID or Google Scholar ID.')
      return
    }
    setError(null)
    lookup(valid)
    scholar.lookup(scholarIds)
  }

  return (
    <div className="mx-auto max-w-wrap px-4 pb-14 pt-8 sm:px-6">
      <ToolHeader
        name="Author Analysis"
        headline="Know the record behind the byline."
        summary="Enter each author’s ORCID or Google Scholar ID to see their publication record."
      />

      <div className="grid items-start gap-5 lg:grid-cols-[0.9fr_1.1fr]">
        <AuthorsEditor
          authors={authors}
          onChange={setAuthors}
          states={states}
          onRetry={(orcid) => lookup([orcid])}
          onAnalyse={analyse}
          busy={busy || scholar.busy}
          error={error}
        />
        <div className="min-w-0 space-y-5">
          {scholarRows.map((row) => (
            <ScholarRecord
              key={row.id}
              id={row.id}
              typedName={row.name}
              state={scholar.states[row.id]}
              onRetry={() => scholar.lookup([row.id])}
            />
          ))}
          {showInsights && !coveredByScholar ? (
            <Suspense fallback={<div className="card p-5 text-sm text-gray-500">Loading author record…</div>}>
              <AuthorInsights authors={authors} states={states} />
            </Suspense>
          ) : scholarRows.length ? null : (
            <div className="card border-dashed p-8 text-center">
              <h2 className="font-serif text-lg font-semibold">The author record appears here</h2>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-gray-600">
                Papers, citations, h-index, papers by year, types of paper and top journals. With two or more authors you
                also get a combined view of the team.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
