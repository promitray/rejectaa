/** One author's Google Scholar figures. Kept apart from the ORCID record: the two sources count differently. */
import type { ReactElement } from 'react'
import { scholarUrl } from '../authors/ids'
import type { ScholarProfile, ScholarState } from '../authors/types'

const nf = new Intl.NumberFormat('en')
const YEARS_SHOWN = 10

export default function ScholarRecord({
  id,
  state,
  typedName,
  onRetry,
  plain = false,
}: {
  id: string
  state: ScholarState
  typedName: string
  onRetry: () => void
  /** Without naming Google Scholar or linking to it (the Professor Profile dashboard). */
  plain?: boolean
}): ReactElement {
  const profile = state.status === 'ok' ? state.data.profile : null
  return (
    <section aria-label={`Google Scholar record${typedName ? ` for ${typedName}` : ''}`} className="card p-5">
      <p className="font-mono text-[11px] uppercase tracking-wider text-gray-500">{plain ? 'Citation profile' : 'Google Scholar'}</p>

      {state.status === 'loading' ? <p className="mt-2 text-sm text-gray-500">Loading…</p> : null}
      {state.status === 'error' ? (
        <p className="mt-2 text-sm text-red-600">
          {state.message}{' '}
          <button type="button" onClick={onRetry} className="underline underline-offset-2">
            Try again
          </button>
        </p>
      ) : null}
      {state.status === 'ok' && !profile ? (
        <p className="mt-2 text-sm text-gray-600">
          {state.data.available
            ? plain ? 'No citation profile was found for this ID.' : 'No Google Scholar profile was found for this ID.'
            : plain ? 'Citation figures are not available right now.' : 'Google Scholar data is not available right now.'}
        </p>
      ) : null}
      {profile ? <Figures profile={profile} plain={plain} /> : null}

      {state.status !== 'loading' && !plain ? (
        <a
          href={scholarUrl(id)}
          target="_blank"
          rel="noreferrer noopener"
          className="mt-3 inline-block text-sm font-semibold text-primary-700 hover:underline"
        >
          Open Google Scholar profile ↗
        </a>
      ) : null}
    </section>
  )
}

function Figures({ profile, plain }: { profile: ScholarProfile; plain: boolean }): ReactElement {
  const tiles = [
    { label: 'Citations', value: profile.citations },
    { label: 'h-index', value: profile.h_index },
    { label: 'i10-index', value: profile.i10_index },
    // with more pages than were read, the number of papers is only a lower bound
    { label: 'Papers', value: profile.articles_listed, more: profile.more_articles },
  ].filter((tile) => tile.value !== null)
  const years = profile.citations_per_year.slice(-YEARS_SHOWN)
  const highest = Math.max(1, ...years.map((point) => point.citations))

  return (
    <>
      <p className="mt-2 text-base font-semibold text-gray-900">{profile.name}</p>
      {profile.affiliation ? <p className="mt-0.5 text-xs text-gray-500">{profile.affiliation}</p> : null}

      <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-lg bg-gray-50 px-3 py-2.5">
            <dd className="text-xl font-semibold tabular-nums text-gray-900">
              {nf.format(tile.value ?? 0)}
              {tile.more ? '+' : ''}
            </dd>
            <dt className="text-xs text-gray-500">{tile.label}</dt>
          </div>
        ))}
      </dl>

      {years.length ? (
        <>
          <h3 className="mt-5 text-xs font-semibold uppercase tracking-wide text-gray-600">Citations per year</h3>
          <ul className="mt-2 flex h-32 items-stretch gap-1.5">
            {years.map((point) => (
              <li
                key={point.year}
                className="flex min-w-0 flex-1 flex-col justify-end text-center"
                title={`${point.year}: ${nf.format(point.citations)} citations`}
              >
                <span className="flex min-h-0 flex-1 items-end border-b border-gray-200">
                  <span
                    className="block w-full rounded-t bg-primary-700"
                    style={{ height: `${(point.citations / highest) * 100}%` }}
                  />
                </span>
                <span className="mt-1 text-[10px] text-gray-500">’{String(point.year).slice(-2)}</span>
                <span className="sr-only">
                  {point.year}: {point.citations} citations
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {profile.articles.length ? (
        <>
          <h3 className="mt-5 text-xs font-semibold uppercase tracking-wide text-gray-600">Most cited papers</h3>
          <ol className="mt-1 divide-y divide-gray-100">
            {profile.articles.slice(0, 5).map((article, index) => (
              <li key={`${index}-${article.title}`} className="flex items-start justify-between gap-3 py-2">
                <span className="min-w-0 text-sm text-gray-800">
                  {article.link && !plain ? (
                    <a href={article.link} target="_blank" rel="noreferrer noopener" className="hover:underline">
                      {article.title}
                    </a>
                  ) : (
                    article.title
                  )}
                  {article.year ? <span className="text-gray-500"> · {article.year}</span> : null}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-gray-500">{nf.format(article.citations)} cited</span>
              </li>
            ))}
          </ol>
        </>
      ) : null}
    </>
  )
}
