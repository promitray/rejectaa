/** One professor's dashboard: who they are, what changed since the last update, and both publication records. */
import type { FormEvent, ReactElement, ReactNode } from 'react'
import { lazy, Suspense, useState } from 'react'
import { orcidUrl, scholarUrl } from '../../authors/ids'
import type { ScholarState } from '../../authors/types'
import { ApiError } from '../../auth/client'
import { normaliseScholarId } from '../../authors/ids'
import { deleteProfessor, linkOpenAlex, linkScholar, refreshProfessor, searchCandidates } from '../../professors/api'
import type { OpenAlexCandidate, ProfessorChanges, ProfessorDetail } from '../../professors/types'
import ScholarRecord from '../ScholarRecord'
import { Alert, Badge, Button, Input, Modal } from '../ui'
import CandidateList from './CandidateList'

// The charts pull in Recharts, so they load with the first dashboard.
const ProfileRecord = lazy(() => import('../AuthorInsights').then((m) => ({ default: m.ProfileRecord })))

const nf = new Intl.NumberFormat('en')
const IDENTIFIED_BY: Record<ProfessorDetail['identified_by'], string> = {
  orcid: 'Identified by ORCID',
  scholar: 'Identified by Google Scholar',
  both: 'Identified by ORCID and Google Scholar',
  chosen: 'Chosen from OpenAlex',
}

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

  const name = profile.record_name ?? profile.typed_name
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
            <p className="mt-1 text-sm text-gray-600">
              {[profile.institution, profile.university && profile.university !== profile.institution ? profile.university : null]
                .filter(Boolean)
                .join(' · ') || 'Institution unknown'}
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
              {profile.orcid ? <ExternalChip href={orcidUrl(profile.orcid)}>ORCID {profile.orcid}</ExternalChip> : null}
              {profile.scholar_id ? <ExternalChip href={scholarUrl(profile.scholar_id)}>Google Scholar</ExternalChip> : null}
              {profile.openalex_id ? (
                <ExternalChip href={`https://openalex.org/authors/${profile.openalex_id}`}>OpenAlex</ExternalChip>
              ) : null}
              <Badge>{IDENTIFIED_BY[profile.identified_by]}</Badge>
            </div>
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

      <ChangesCard changes={profile.changes} />

      {!profile.openalex && !profile.orcid ? <LinkOpenAlex profile={profile} onChanged={onChanged} /> : null}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className="card p-5" aria-label="OpenAlex record">
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-mono text-[11px] uppercase tracking-wider text-gray-500">{profile.orcid ? 'OpenAlex · ORCID' : 'OpenAlex'}</p>
            {profile.openalex?.works_truncated ? <span className="text-[11px] text-gray-500">first 1,000 papers</span> : null}
          </div>
          {profile.openalex ? (
            <Suspense fallback={<p className="mt-3 text-sm text-gray-500">Loading charts…</p>}>
              <div className="mt-1">
                <ProfileRecord profile={profile.openalex} />
              </div>
            </Suspense>
          ) : (
            <p className="mt-3 text-sm text-gray-600">No OpenAlex record is linked to this profile.</p>
          )}
        </section>

        <div className="space-y-5">
          {profile.scholar_id ? (
            <ScholarRecord
              id={profile.scholar_id}
              typedName={profile.typed_name}
              state={scholarState(profile)}
              onRetry={() => void refresh()}
            />
          ) : (
            <AddScholar profile={profile} onChanged={onChanged} />
          )}
          <p className="px-1 text-[11px] leading-4 text-gray-500">
            OpenAlex and Google Scholar count papers and citations differently, so their figures are shown apart. Only
            you can see this profile.
          </p>
        </div>
      </div>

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

function scholarState(profile: ProfessorDetail): ScholarState {
  return {
    status: 'ok',
    data: {
      scholar_id: profile.scholar_id ?? '',
      available: profile.scholar !== null,
      found: profile.scholar !== null,
      profile: profile.scholar,
    },
  }
}

function ExternalChip({ href, children }: { href: string; children: ReactNode }): ReactElement {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="rounded-full border border-gray-200 bg-white px-2.5 py-0.5 font-medium text-gray-700 hover:border-lav hover:text-primary-700"
    >
      {children} ↗
    </a>
  )
}

function ChangesCard({ changes }: { changes: ProfessorChanges | null }): ReactElement {
  if (!changes) {
    return (
      <section className="card flex items-center gap-3 border-dashed p-4 text-sm text-gray-600">
        <span className="h-2 w-2 shrink-0 rounded-full bg-coral" aria-hidden="true" />
        What changed will appear here after the next update.
      </section>
    )
  }
  const tiles = [
    { label: 'New papers', value: changes.new_works, signed: false },
    { label: 'New citations', value: changes.new_citations, signed: false, note: 'OpenAlex' },
    { label: 'h-index', value: changes.h_index_change, signed: true, note: 'OpenAlex' },
    { label: 'New citations', value: changes.scholar_new_citations, signed: false, note: 'Google Scholar' },
    { label: 'h-index', value: changes.scholar_h_index_change, signed: true, note: 'Google Scholar' },
  ].filter((tile) => tile.value !== null) as { label: string; value: number; signed: boolean; note?: string }[]
  const quiet = tiles.every((tile) => tile.value === 0)

  return (
    <section className="card p-5" aria-label="Recent activity">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-serif text-lg font-semibold">Since {when(changes.since)}</h3>
        {quiet ? <span className="text-xs text-gray-500">No change since then.</span> : null}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((tile) => (
          <div key={`${tile.label}-${tile.note ?? ''}`} className="rounded-lg bg-paper px-3 py-2.5">
            <dd className={`text-xl font-semibold tabular-nums ${tile.value > 0 ? 'text-green-700' : tile.value < 0 ? 'text-red-700' : 'text-gray-900'}`}>
              {tile.value > 0 ? '+' : ''}
              {nf.format(tile.value)}
            </dd>
            <dt className="text-xs text-gray-600">
              {tile.label}
              {tile.note ? <span className="block text-[11px] text-gray-500">{tile.note}</span> : null}
            </dt>
          </div>
        ))}
      </dl>
      {changes.new_work_ids.length ? (
        <p className="mt-3 text-xs text-gray-600">
          New in OpenAlex:{' '}
          {changes.new_work_ids.slice(0, 8).map((id, index) => (
            <span key={id}>
              {index ? ', ' : ''}
              <a href={`https://openalex.org/works/${id}`} target="_blank" rel="noreferrer noopener" className="font-mono text-primary-700 hover:underline">
                {id}
              </a>
            </span>
          ))}
          {changes.new_work_ids.length > 8 ? ` and ${changes.new_work_ids.length - 8} more` : ''}
        </p>
      ) : null}
    </section>
  )
}

/** A Google Scholar-only profile: let the professor pick their OpenAlex record to add papers, journals and topics. */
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
      setError(err instanceof Error ? err.message : 'OpenAlex could not be searched.')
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
      <h3 className="font-serif text-lg font-semibold">Add your OpenAlex record</h3>
      <p className="mt-1 text-sm text-gray-600">
        OpenAlex adds papers per year, journals and research topics. We could not tell which record is yours on our own.
      </p>
      {candidates === null ? (
        <Button className="mt-3" variant="secondary" onClick={() => void find()} loading={busy}>
          Find my OpenAlex record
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

/** No Scholar ID yet: add one here, without setting the profile up again. */
function AddScholar({ profile, onChanged }: { profile: ProfessorDetail; onChanged: (next: ProfessorDetail) => void }): ReactElement {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ id: string; message: string } | null>(null)

  async function add(id: string, accept: boolean): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      onChanged(await linkScholar(profile.id, id, accept))
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ids_mismatch') {
        setConfirm({ id, message: err.message })
      } else {
        setError(err instanceof Error ? err.message : 'The Google Scholar ID could not be added.')
      }
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    const id = normaliseScholarId(value)
    if (!id) {
      setError('Not a valid Google Scholar ID. Paste the 12-character ID or your Scholar profile link.')
      return
    }
    void add(id, false)
  }

  return (
    <section className="card p-5" aria-label="Add Google Scholar">
      <p className="font-mono text-[11px] uppercase tracking-wider text-gray-500">Google Scholar</p>
      {confirm ? (
        <>
          <div className="mt-3">
            <Alert tone="warning">{confirm.message}</Alert>
          </div>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirm(null)} disabled={busy}>
              Change the ID
            </Button>
            <Button onClick={() => void add(confirm.id, true)} loading={busy}>
              Yes, it is the same person
            </Button>
          </div>
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <h3 className="mt-1 font-serif text-lg font-semibold">Add your Google Scholar profile</h3>
          <p className="mt-1 text-sm text-gray-600">
            Shows your Scholar citations, h-index, citations per year and most cited papers next to the OpenAlex record.
          </p>
          <label htmlFor="add-scholar" className="mt-3 block text-sm font-medium text-gray-800">
            Google Scholar ID or profile link
          </label>
          <div className="mt-1 flex flex-col gap-2 sm:flex-row">
            <Input
              id="add-scholar"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="scholar.google.com/citations?user=…"
              className="font-mono"
            />
            <button type="submit" className="btn btn-plum shrink-0" disabled={busy || !value.trim()}>
              {busy ? 'Adding…' : 'Add'}
            </button>
          </div>
          <p className="mt-1.5 text-xs text-gray-500">
            Find it in the address of your Scholar profile, after “user=”.
          </p>
        </form>
      )}
      {error ? <div className="mt-3"><Alert>{error}</Alert></div> : null}
    </section>
  )
}
