/**
 * One professor's profile: who they are, then their research interests, About, and their latest updates.
 * Publication figures live in Author Analysis, so they are not repeated here. A part with no data is not shown.
 */
import type { ReactElement } from 'react'
import { lazy, Suspense, useState } from 'react'
import { deleteProfessor, linkOpenAlex, refreshProfessor, searchCandidates } from '../../professors/api'
import { hasSection } from '../../professors/sections'
import type { OpenAlexCandidate, ProfessorDetail } from '../../professors/types'
import { Alert, Button, Modal } from '../ui'
import CandidateList from './CandidateList'

// The sections pull in Recharts (the interests chart), so they load with the first profile.
const ResearchSection = lazy(() => import('./ResearchSections'))

function when(value: string): string {
  const date = new Date(value)
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 14) return `${days} days ago`
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

export default function ProfessorDashboard({
  profile,
  onChanged,
  onRemoved,
}: {
  profile: ProfessorDetail
  onChanged: (next: ProfessorDetail) => void
  /** ``notMe``: the user said this record is not them, so the setup form opens again with their name. */
  onRemoved: (notMe: boolean) => void
}): ReactElement {
  const [refreshing, setRefreshing] = useState(false)
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null)
  const [removing, setRemoving] = useState<null | 'notMe' | 'remove'>(null)
  const [removeBusy, setRemoveBusy] = useState(false)
  // Only what this researcher has something for; the rest is not shown at all.
  const showAbout = hasSection('about', profile.research)
  const showInterests = hasSection('interests', profile.research)
  const showNews = hasSection('news', profile.research)

  const name = profile.record_name ?? profile.typed_name
  // The current position comes from the researcher's own record; otherwise the institution on their papers.
  const position = profile.research?.about.current_positions[0]
  const designation = position ? [position.role, position.department].filter(Boolean).join(', ') : ''
  const refreshBlocked = profile.next_manual_refresh_at !== null

  async function refresh(): Promise<void> {
    setRefreshing(true)
    setMessage(null)
    try {
      onChanged(await refreshProfessor(profile.id))
      setMessage({ tone: 'success', text: 'Updated just now.' })
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'The profile could not be updated.' })
    } finally {
      setRefreshing(false)
    }
  }

  async function remove(): Promise<void> {
    const notMe = removing === 'notMe'
    setRemoveBusy(true)
    try {
      await deleteProfessor(profile.id)
      setRemoving(null)
      onRemoved(notMe)
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'The profile could not be removed.' })
      setRemoving(null)
    } finally {
      setRemoveBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* who */}
      <section className="card relative overflow-hidden p-6">
        <span className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-plum via-primary-700 to-coral" aria-hidden="true" />
        <div className="flex flex-wrap items-start gap-4">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-plum font-serif text-2xl font-semibold text-white" aria-hidden="true">
            {name.charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-serif text-2xl font-semibold leading-tight">{name}</h2>
            {position ? (
              <p className="mt-1 text-sm text-gray-700">
                {designation ? <span className="font-medium">{designation}</span> : null}
                {designation ? ' · ' : ''}
                {position.organization}
              </p>
            ) : (
              (profile.institution || profile.university) ? (
                <p className="mt-1 text-sm text-gray-600">
                  {[profile.institution, profile.university && profile.university !== profile.institution ? profile.university : null]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              ) : null
            )}
            {profile.name_check === 'mismatch' ? (
              <p className="mt-3 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
                You entered “{profile.typed_name}”, which does not look like the name on this record. You confirmed it is
                the right person.
              </p>
            ) : null}
          </div>
          <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:items-end">
            <Button
              onClick={() => void refresh()}
              loading={refreshing}
              disabled={refreshBlocked}
              title={refreshBlocked ? `Available again ${new Date(profile.next_manual_refresh_at as string).toLocaleString()}` : undefined}
            >
              {refreshBlocked ? 'Refreshed today' : 'Refresh now'}
            </Button>
            <p className="text-xs text-gray-500 sm:text-right">
              Last updated {when(profile.refreshed_at)} · updates every week
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-x-4 gap-y-1 border-t border-gray-100 pt-3 text-xs">
          <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => setRemoving('notMe')}>
            This is not me / change
          </button>
          <button type="button" className="text-gray-500 hover:text-red-700" onClick={() => setRemoving('remove')}>
            Remove profile
          </button>
        </div>
      </section>

      {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
      {profile.warnings.map((warning) => (
        <Alert key={warning} tone="warning">
          {warning}
        </Alert>
      ))}

      {!profile.openalex && !profile.orcid ? <LinkOpenAlex profile={profile} onChanged={onChanged} /> : null}

      {showAbout || showInterests || showNews ? (
        <Suspense fallback={<div className="card p-5 text-sm text-gray-500">Loading…</div>}>
          {showInterests ? <ResearchSection section="interests" profile={profile} /> : null}
          {showAbout ? <ResearchSection section="about" profile={profile} /> : null}
          {showNews ? <ResearchSection section="news" profile={profile} /> : null}
        </Suspense>
      ) : !profile.research ? (
        <section className="card p-5 text-sm text-gray-600">
          The profile fills in with the first update. Use “Refresh now”, or check back after the weekly update.
        </section>
      ) : null}

      <Modal
        open={removing !== null}
        title={removing === 'notMe' ? 'This is not me' : 'Remove this profile?'}
        onClose={() => setRemoving(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoving(null)} disabled={removeBusy}>
              Keep it
            </Button>
            <Button variant="danger" onClick={() => void remove()} loading={removeBusy}>
              {removing === 'notMe' ? 'Remove and set up again' : 'Remove profile'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-gray-700">
          {removing === 'notMe'
            ? 'The profile and its history are removed, and you can set it up again with the right ORCID iD, Google Scholar ID or record.'
            : 'The profile and its weekly history are deleted. You can add the researcher again later.'}
        </p>
      </Modal>
    </div>
  )
}

/** A Google Scholar-only profile: let the professor pick their OpenAlex record to add papers, journals and topics. Shown without naming the source. */
function LinkOpenAlex({ profile, onChanged }: { profile: ProfessorDetail; onChanged: (next: ProfessorDetail) => void }): ReactElement {
  const [candidates, setCandidates] = useState<OpenAlexCandidate[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [choosing, setChoosing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function find(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      setCandidates(await searchCandidates(profile.record_name ?? profile.typed_name, profile.university))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your publication record could not be searched.')
    } finally {
      setBusy(false)
    }
  }

  async function choose(candidate: OpenAlexCandidate): Promise<void> {
    setChoosing(candidate.openalex_id)
    setError(null)
    try {
      onChanged(await linkOpenAlex(profile.id, candidate.openalex_id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The record could not be linked.')
    } finally {
      setChoosing(null)
    }
  }

  return (
    <section className="card p-5">
      <h3 className="font-serif text-lg font-semibold">Add your publication record</h3>
      <p className="mt-1 text-sm text-gray-600">
        Adds your research interests and latest work. We could not tell which record is yours on our own.
      </p>
      {candidates === null ? (
        <Button className="mt-3" variant="secondary" onClick={() => void find()} loading={busy}>
          Find my publication record
        </Button>
      ) : (
        <div className="mt-4">
          <CandidateList candidates={candidates} choosing={choosing} onChoose={(c) => void choose(c)} />
        </div>
      )}
      {error ? <div className="mt-3"><Alert>{error}</Alert></div> : null}
    </section>
  )
}
