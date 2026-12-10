/** OpenAlex researchers to choose from when no ORCID or Scholar ID is known. */
import type { ReactElement } from 'react'
import type { OpenAlexCandidate } from '../../professors/types'
import { Button } from '../ui'

const nf = new Intl.NumberFormat('en')

export default function CandidateList({
  candidates,
  choosing,
  onChoose,
}: {
  candidates: OpenAlexCandidate[]
  /** The id being saved, so its button shows a spinner and the others wait. */
  choosing: string | null
  onChoose: (candidate: OpenAlexCandidate) => void
}): ReactElement {
  if (candidates.length === 0) {
    return (
      <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-600">
        No researcher with this name was found in OpenAlex. Check the spelling, or add your ORCID iD or Google Scholar
        ID instead.
      </p>
    )
  }
  return (
    <ul className="space-y-2.5">
      {candidates.map((candidate) => (
        <li key={candidate.openalex_id} className="card flex flex-wrap items-start gap-3 p-4">
          <div className="min-w-0 flex-1">
            <p className="font-serif text-base font-semibold text-gray-900">{candidate.name}</p>
            {candidate.institution ? (
              <p className="mt-0.5 text-xs text-gray-600">
                {candidate.institution}
                {candidate.institutions.length > 1 ? (
                  <span className="text-gray-500"> · also {candidate.institutions.slice(1, 3).join(', ')}</span>
                ) : null}
              </p>
            ) : null}
            <p className="mt-1.5 text-xs tabular-nums text-gray-600">
              {nf.format(candidate.works_count)} papers · {nf.format(candidate.cited_by_count)} citations
              {candidate.orcid ? <span className="font-mono text-gray-500"> · ORCID {candidate.orcid}</span> : null}
            </p>
            {candidate.topics.length ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {candidate.topics.map((topic) => (
                  <span key={topic} className="rounded-full bg-lav-bg px-2 py-0.5 text-[11px] text-primary-700">
                    {topic}
                  </span>
                ))}
              </div>
            ) : null}
            {candidate.email_match ? (
              <p className="mt-2 text-[11px] font-semibold text-green-700">✓ Same university as your email</p>
            ) : candidate.institution_match ? (
              <p className="mt-2 text-[11px] font-semibold text-green-700">✓ Same institution as you entered</p>
            ) : null}
          </div>
          <Button
            onClick={() => onChoose(candidate)}
            loading={choosing === candidate.openalex_id}
            disabled={choosing !== null}
            className="shrink-0"
          >
            This is me
          </Button>
        </li>
      ))}
    </ul>
  )
}
