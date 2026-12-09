/** Calls to /professors. All the logic (identifying the researcher, limits, ownership) is on the server. */
import { apiFetch, apiJson } from '../auth/client'
import type { CreateProfessorBody, EmailLookup, OpenAlexCandidate, ProfessorDetail, ProfessorSummary } from './types'

const path = (id: string): string => `/professors/${encodeURIComponent(id)}`

export function listProfessors(): Promise<ProfessorSummary[]> {
  return apiFetch<ProfessorSummary[]>('/professors')
}

export function getProfessor(id: string): Promise<ProfessorDetail> {
  return apiFetch<ProfessorDetail>(path(id))
}

export function createProfessor(body: CreateProfessorBody): Promise<ProfessorDetail> {
  return apiJson<ProfessorDetail>('/professors', 'POST', body)
}

export function searchCandidates(name: string, university: string, email = ''): Promise<OpenAlexCandidate[]> {
  const query = new URLSearchParams({ name, university, email })
  return apiFetch<OpenAlexCandidate[]>(`/professors/candidates?${query.toString()}`)
}

export function refreshProfessor(id: string): Promise<ProfessorDetail> {
  return apiFetch<ProfessorDetail>(`${path(id)}/refresh`, { method: 'POST' })
}

export function linkOpenAlex(id: string, openalexId: string): Promise<ProfessorDetail> {
  return apiJson<ProfessorDetail>(`${path(id)}/link-openalex`, 'POST', { openalex_id: openalexId })
}

export function linkScholar(id: string, scholarId: string, acceptNameMismatch = false): Promise<ProfessorDetail> {
  return apiJson<ProfessorDetail>(`${path(id)}/link-scholar`, 'POST', {
    scholar_id: scholarId,
    accept_name_mismatch: acceptNameMismatch,
  })
}

export function deleteProfessor(id: string): Promise<void> {
  return apiFetch<void>(path(id), { method: 'DELETE' })
}

/** The university behind an email address. Empty: the signed-in account's email. */
export function lookupEmailInstitution(email = ''): Promise<EmailLookup> {
  return apiFetch<EmailLookup>(`/professors/email-institution?${new URLSearchParams({ email }).toString()}`)
}
