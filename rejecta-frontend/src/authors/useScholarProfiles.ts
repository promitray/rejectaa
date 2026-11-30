import { useCallback, useState } from 'react'
import { apiFetch } from '../auth/client'
import type { ScholarResponse, ScholarState } from './types'

/** Answers kept for this page load, so a second click does not use another search. */
const answered = new Map<string, ScholarResponse>()

/** Google Scholar figures for the ids the user entered, asked for when "Analyse authors" is pressed. */
export function useScholarProfiles(): {
  states: Record<string, ScholarState>
  busy: boolean
  lookup: (ids: string[]) => void
} {
  const [states, setStates] = useState<Record<string, ScholarState>>({})

  const load = useCallback((id: string) => {
    const known = answered.get(id)
    if (known) {
      setStates((current) => ({ ...current, [id]: { status: 'ok', data: known } }))
      return
    }
    setStates((current) => ({ ...current, [id]: { status: 'loading' } }))
    apiFetch<ScholarResponse>(`/authors/scholar?scholar_id=${encodeURIComponent(id)}`)
      .then((data) => {
        // "Not available" is not kept: it changes as soon as the server is set up.
        if (data.available) answered.set(id, data)
        setStates((current) => ({ ...current, [id]: { status: 'ok', data } }))
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : 'Google Scholar data could not be loaded'
        setStates((current) => ({ ...current, [id]: { status: 'error', message } }))
      })
  }, [])

  const lookup = useCallback(
    (ids: string[]) => {
      for (const id of new Set(ids)) load(id)
    },
    [load],
  )

  const busy = Object.values(states).some((state) => state.status === 'loading')
  return { states, busy, lookup }
}
