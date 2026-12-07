/**
 * Adding a professor: name, university, and an ORCID iD or Google Scholar ID.
 *
 * With an id the server identifies the researcher itself, so there is nothing to pick. Without one, a few OpenAlex
 * records are shown and the professor chooses theirs. Nothing is saved before that, and a name that does not match
 * the record must be confirmed.
 *
 * What the account already knows is filled in: the name from sign-up, and the email with the university behind it
 * (found by its domain on the server). Everything stays editable.
 */
import type { FormEvent, ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../../auth/AuthProvider'
import { ApiError } from '../../auth/client'
import { normaliseOrcid, normaliseScholarId } from '../../authors/ids'
import { createProfessor, lookupEmailInstitution, searchCandidates } from '../../professors/api'
import type { CreateProfessorBody, EmailLookup, OpenAlexCandidate, ProfessorDetail } from '../../professors/types'
import { Alert, Button, Field, Input } from '../ui'
import CandidateList from './CandidateList'

type Step =
  | { kind: 'form' }
  | { kind: 'choose'; candidates: OpenAlexCandidate[] }
  | { kind: 'confirm'; body: CreateProfessorBody; message: string; recordName: string | null; scholarName: string | null }

export interface OnboardingDefaults {
  name?: string
  university?: string
}

export default function ProfessorOnboarding({
  defaults,
  onCreated,
  onCancel,
}: {
  defaults?: OnboardingDefaults
  onCreated: (profile: ProfessorDetail) => void
  onCancel?: () => void
}): ReactElement {
  const { me } = useAuth()
  const [name, setName] = useState(defaults?.name ?? me?.full_name?.trim() ?? '')
  const [university, setUniversity] = useState(defaults?.university ?? '')
  const [email, setEmail] = useState('')
  const [emailLookup, setEmailLookup] = useState<EmailLookup | null>(null)
  const [lookingUp, setLookingUp] = useState(false)
  // The university was filled in from the email, so a new email may replace it. Typed by the user: left alone.
  const universityFromEmail = useRef(false)
  const lookedUpEmail = useRef<string | null>(null)
  const [orcid, setOrcid] = useState('')
  const [scholarId, setScholarId] = useState('')
  const [step, setStep] = useState<Step>({ kind: 'form' })
  const [busy, setBusy] = useState(false)
  const [choosing, setChoosing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; orcid?: string; scholar?: string }>({})

  function applyLookup(result: EmailLookup): void {
    setEmailLookup(result)
    const found = result.institution
    if (found && (universityFromEmail.current || !university.trim())) {
      setUniversity(found.name)
      universityFromEmail.current = true
    }
  }

  // The account's own email first: an academic address fills in the email and the university.
  useEffect(() => {
    let cancelled = false
    setLookingUp(true)
    lookupEmailInstitution()
      .then((result) => {
        if (cancelled || result.personal || !result.domain || !me?.email) return
        setEmail(me.email)
        lookedUpEmail.current = me.email.trim().toLowerCase()
        applyLookup(result)
      })
      .catch(() => undefined) // only a help: the form works without it
      .finally(() => {
        if (!cancelled) setLookingUp(false)
      })
    return () => {
      cancelled = true
    }
    // once, when the form opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function lookUpTypedEmail(): void {
    const typed = email.trim().toLowerCase()
    if (typed === (lookedUpEmail.current ?? '')) return
    lookedUpEmail.current = typed
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(typed)) {
      setEmailLookup(null)
      return
    }
    setLookingUp(true)
    lookupEmailInstitution(typed)
      .then(applyLookup)
      .catch(() => setEmailLookup(null))
      .finally(() => setLookingUp(false))
  }

  async function save(body: CreateProfessorBody): Promise<void> {
    setError(null)
    try {
      onCreated(await createProfessor(body))
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'name_mismatch' || err.code === 'ids_mismatch')) {
        setStep({
          kind: 'confirm',
          body,
          message: err.message,
          recordName: typeof err.data.record_name === 'string' ? err.data.record_name : null,
          scholarName: typeof err.data.scholar_name === 'string' ? err.data.scholar_name : null,
        })
        return
      }
      setError(err instanceof Error ? err.message : 'The profile could not be saved.')
    }
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    const errors: typeof fieldErrors = {}
    if (name.trim().length < 2) errors.name = 'Enter the professor’s name.'
    const cleanOrcid = orcid.trim() ? normaliseOrcid(orcid) : null
    if (orcid.trim() && !cleanOrcid) errors.orcid = 'Not a valid ORCID iD (0000-0000-0000-0000, or the orcid.org link).'
    const cleanScholar = scholarId.trim() ? normaliseScholarId(scholarId) : null
    if (scholarId.trim() && !cleanScholar) errors.scholar = 'Not a valid Google Scholar ID (12 characters, or the profile link).'
    setFieldErrors(errors)
    if (Object.keys(errors).length) return

    setBusy(true)
    setError(null)
    try {
      if (cleanOrcid || cleanScholar) {
        await save({ name: name.trim(), university: university.trim(), orcid: cleanOrcid, scholar_id: cleanScholar, email: email.trim() || null })
      } else {
        setStep({ kind: 'choose', candidates: await searchCandidates(name.trim(), university.trim(), email.trim()) })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function choose(candidate: OpenAlexCandidate): Promise<void> {
    setChoosing(candidate.openalex_id)
    await save({ name: name.trim(), university: university.trim(), openalex_id: candidate.openalex_id, email: email.trim() || null })
    setChoosing(null)
  }

  async function confirm(body: CreateProfessorBody): Promise<void> {
    setBusy(true)
    await save({ ...body, accept_name_mismatch: true })
    setBusy(false)
  }

  return (
    <section className="card mx-auto max-w-2xl p-6 shadow-[0_18px_40px_-30px_rgba(50,30,70,0.55)]">
      {step.kind === 'form' ? (
        <form onSubmit={(event) => void submit(event)} noValidate>
          <h2 className="font-serif text-xl font-semibold">Set up a professor profile</h2>
          <p className="mt-1 text-sm text-gray-600">
            Your publication record from OpenAlex and Google Scholar, saved and updated every week.
          </p>

          <div className="mt-5 grid gap-x-4 sm:grid-cols-2 sm:[&>*]:!mt-0">
            <Field
              label="Full name"
              htmlFor="prof-name"
              error={fieldErrors.name}
              hint={me?.full_name?.trim() && name === me.full_name.trim() ? 'From your account.' : undefined}
            >
              <Input id="prof-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={200} />
            </Field>
            <Field label="University email" htmlFor="prof-email" hint={<EmailHint lookup={emailLookup} busy={lookingUp} />}>
              <Input
                id="prof-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={lookUpTypedEmail}
                placeholder="name@university.edu"
                autoComplete="email"
                maxLength={254}
              />
            </Field>
          </div>
          <Field
            label="University or institute"
            htmlFor="prof-university"
            hint={
              universityFromEmail.current && emailLookup?.institution?.name === university ? (
                <span className="font-semibold text-green-700">✓ Found from your email ({emailLookup.institution.domain})</span>
              ) : undefined
            }
          >
            <Input
              id="prof-university"
              value={university}
              onChange={(e) => {
                universityFromEmail.current = false
                setUniversity(e.target.value)
              }}
              maxLength={300}
            />
          </Field>

          <div className="mt-5 rounded-xl bg-lav-bg/60 p-4">
            <p className="text-sm font-semibold text-gray-900">How should we find you?</p>
            <p className="mt-0.5 text-xs text-gray-600">
              An ORCID iD or Google Scholar ID identifies you exactly. Give one or both. Without either, we show you
              researchers with your name to choose from.
            </p>
            <div className="mt-3 grid gap-x-4 sm:grid-cols-2 sm:[&>*]:!mt-0">
              <Field label="ORCID iD" htmlFor="prof-orcid" error={fieldErrors.orcid} hint="Most reliable.">
                <Input id="prof-orcid" value={orcid} onChange={(e) => setOrcid(e.target.value)} placeholder="0000-0000-0000-0000" className="font-mono" />
              </Field>
              <Field label="Google Scholar ID" htmlFor="prof-scholar" error={fieldErrors.scholar} hint="Or paste your Scholar profile link.">
                <Input id="prof-scholar" value={scholarId} onChange={(e) => setScholarId(e.target.value)} className="font-mono" />
              </Field>
            </div>
          </div>

          {error ? <div className="mt-4"><Alert>{error}</Alert></div> : null}

          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            {onCancel ? (
              <Button variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            ) : null}
            <button type="submit" className="btn btn-plum" disabled={busy}>
              {busy ? 'Looking you up…' : orcid.trim() || scholarId.trim() ? 'Create my profile' : 'Find my record'}
            </button>
          </div>
        </form>
      ) : null}

      {step.kind === 'choose' ? (
        <div>
          <h2 className="font-serif text-xl font-semibold">Which one is you?</h2>
          <p className="mt-1 text-sm text-gray-600">
            Researchers named “{name.trim()}” in OpenAlex. Choose your own record; nothing is saved until you do.
          </p>
          <div className="mt-4">
            <CandidateList candidates={step.candidates} choosing={choosing} onChoose={(c) => void choose(c)} />
          </div>
          {error ? <div className="mt-4"><Alert>{error}</Alert></div> : null}
          <div className="mt-4 flex justify-between gap-2">
            <Button variant="ghost" onClick={() => setStep({ kind: 'form' })} disabled={choosing !== null}>
              ← None of these, go back
            </Button>
          </div>
        </div>
      ) : null}

      {step.kind === 'confirm' ? (
        <div>
          <h2 className="font-serif text-xl font-semibold">Is this the right person?</h2>
          <div className="mt-3">
            <Alert tone="warning">{step.message}</Alert>
          </div>
          <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
            <div className="rounded-lg bg-gray-50 px-3 py-2">
              <dt className="text-xs text-gray-500">You entered</dt>
              <dd className="font-medium text-gray-900">{step.body.name}</dd>
            </div>
            {step.recordName ? (
              <div className="rounded-lg bg-gray-50 px-3 py-2">
                <dt className="text-xs text-gray-500">{step.body.orcid ? 'ORCID record' : 'Record'}</dt>
                <dd className="font-medium text-gray-900">{step.recordName}</dd>
              </div>
            ) : null}
            {step.scholarName ? (
              <div className="rounded-lg bg-gray-50 px-3 py-2">
                <dt className="text-xs text-gray-500">Google Scholar</dt>
                <dd className="font-medium text-gray-900">{step.scholarName}</dd>
              </div>
            ) : null}
          </dl>
          {error ? <div className="mt-4"><Alert>{error}</Alert></div> : null}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setStep({ kind: 'form' })} disabled={busy}>
              Change the details
            </Button>
            <Button onClick={() => void confirm(step.body)} loading={busy}>
              Yes, this is the right person
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  )
}

function EmailHint({ lookup, busy }: { lookup: EmailLookup | null; busy: boolean }): ReactElement {
  if (busy) return <>Looking up your university…</>
  if (lookup?.personal) return <>A personal address. A university email finds your university automatically.</>
  if (lookup?.domain && !lookup.institution) return <>We could not tell the university from {lookup.domain}. Type it below.</>
  return <>Only its domain is used, to find your university. Not shown or stored.</>
}
