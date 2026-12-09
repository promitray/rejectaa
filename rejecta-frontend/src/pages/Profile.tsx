/** Professor Profile: a saved publication record, updated weekly. An account can follow several researchers. */
import type { ReactElement } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ToolHeader } from '../components/design'
import ProfessorDashboard from '../components/professors/ProfessorDashboard'
import type { OnboardingDefaults } from '../components/professors/ProfessorOnboarding'
import ProfessorOnboarding from '../components/professors/ProfessorOnboarding'
import { SkeletonBlock } from '../components/Loaders'
import { Alert } from '../components/ui'
import { getProfessor, listProfessors } from '../professors/api'
import type { ProfessorDetail, ProfessorSummary } from '../professors/types'

export default function Profile(): ReactElement {
  const { id } = useParams<{ id?: string }>()
  const navigate = useNavigate()
  const [list, setList] = useState<ProfessorSummary[] | null>(null)
  const [detail, setDetail] = useState<ProfessorDetail | null>(null)
  const [adding, setAdding] = useState<OnboardingDefaults | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadList = useCallback(async (): Promise<ProfessorSummary[]> => {
    const rows = await listProfessors()
    setList(rows)
    return rows
  }, [])

  useEffect(() => {
    loadList().catch((err: unknown) => setError(err instanceof Error ? err.message : 'Profiles could not be loaded.'))
  }, [loadList])

  // The profile on screen: the one in the address, else the first.
  const selectedId = id ?? list?.[0]?.id ?? null
  useEffect(() => {
    if (!selectedId) {
      setDetail(null)
      return
    }
    if (detail?.id === selectedId) return
    let cancelled = false
    setDetail(null)
    setError(null)
    getProfessor(selectedId)
      .then((next) => {
        if (!cancelled) setDetail(next)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'This profile could not be loaded.')
      })
    return () => {
      cancelled = true
    }
    // only when the selection changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  function created(next: ProfessorDetail): void {
    setAdding(null)
    setDetail(next)
    void loadList()
    navigate(`/profile/${next.id}`)
  }

  function changed(next: ProfessorDetail): void {
    setDetail(next)
    setList((rows) => rows?.map((row) => (row.id === next.id ? { ...row, ...next } : row)) ?? rows)
  }

  function removed(notMe: boolean): void {
    const gone = detail
    setDetail(null)
    void loadList()
    navigate('/profile', { replace: true })
    if (notMe && gone) setAdding({ name: gone.typed_name, university: gone.university })
  }

  const loading = list === null && !error
  const showOnboarding = adding !== null || (list !== null && list.length === 0)

  return (
    <div className="mx-auto max-w-wrap px-4 pb-14 pt-8 sm:px-6">
      <ToolHeader
        name="Professor Profile"
        headline="Your research record, kept up to date."
        summary="Papers, citations, h-index, journals and topics from OpenAlex and Google Scholar, refreshed every week."
      />

      {/* switching between profiles, when an account has more than one */}
      {list && list.length > 1 && !showOnboarding ? (
        <nav aria-label="Profiles" className="mb-5 flex flex-wrap items-center gap-2">
          {list.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => navigate(`/profile/${row.id}`)}
              aria-current={row.id === selectedId ? 'page' : undefined}
              className={`max-w-[16rem] truncate rounded-full px-3.5 py-1.5 text-sm transition ${
                row.id === selectedId
                  ? 'bg-plum text-white'
                  : 'border border-gray-200 bg-white text-gray-700 hover:border-lav'
              }`}
            >
              {row.record_name ?? row.typed_name}
            </button>
          ))}
        </nav>
      ) : null}

      {error ? (
        <div className="mb-5">
          <Alert>{error}</Alert>
        </div>
      ) : null}

      {loading ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading profile">
          <SkeletonBlock className="h-36" />
          <SkeletonBlock className="h-24" />
          <SkeletonBlock className="h-72" />
        </div>
      ) : showOnboarding ? (
        <ProfessorOnboarding
          key={JSON.stringify(adding)}
          defaults={adding ?? undefined}
          onCreated={created}
          onCancel={list && list.length > 0 ? () => setAdding(null) : undefined}
        />
      ) : detail ? (
        <ProfessorDashboard profile={detail} onChanged={changed} onRemoved={removed} />
      ) : !error ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading profile">
          <SkeletonBlock className="h-36" />
          <SkeletonBlock className="h-72" />
        </div>
      ) : null}
    </div>
  )
}
