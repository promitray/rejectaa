/** Mirrors rejecta-api/services/professors (service.py and openalex_search.py). */
import type { AuthorProfile, ScholarProfile } from '../authors/types'
import type { ResearchInsights } from './research'

export type NameCheck = 'match' | 'mismatch' | 'unknown'
export type IdentifiedBy = 'orcid' | 'scholar' | 'both' | 'chosen'

export interface ProfessorSummary {
  id: string
  typed_name: string
  university: string
  orcid: string | null
  scholar_id: string | null
  openalex_id: string | null
  identified_by: IdentifiedBy
  name_check: NameCheck
  /** The name on the ORCID / OpenAlex / Scholar record. */
  record_name: string | null
  institution: string | null
  works_count: number | null
  cited_by_count: number | null
  h_index: number | null
  refreshed_at: string
  created_at: string
}

/** What changed since the previous update. A field is null when a source had nothing to compare. */
export interface ProfessorChanges {
  since: string
  new_works: number | null
  new_citations: number | null
  h_index_change: number | null
  scholar_new_citations: number | null
  scholar_h_index_change: number | null
  new_work_ids: string[]
}

export interface ProfessorDetail extends ProfessorSummary {
  manual_refresh_at: string | null
  /** Null: "Refresh now" is available. */
  next_manual_refresh_at: string | null
  openalex: AuthorProfile | null
  scholar: ScholarProfile | null
  changes: ProfessorChanges | null
  /** For this response only: a source that could not be used. */
  warnings: string[]
  /** About, interests, collaborations, impact, achievements and coverage. Null until first built. */
  research: ResearchInsights | null
  research_refreshed_at: string | null
}

export interface OpenAlexCandidate {
  openalex_id: string
  name: string
  orcid: string | null
  institution: string | null
  institutions: string[]
  works_count: number
  cited_by_count: number
  topics: string[]
  name_check: NameCheck
  institution_match: boolean
  /** One of the researcher's institutions is the university behind the user's email. */
  email_match: boolean
}

export interface CreateProfessorBody {
  name: string
  university: string
  orcid?: string | null
  scholar_id?: string | null
  openalex_id?: string | null
  /** Only its domain is used, to find the university. Not stored. */
  email?: string | null
  accept_name_mismatch?: boolean
}

/** Mirrors rejecta-api/services/professors/email_domain.py. */
export interface EmailLookup {
  domain: string | null
  /** A personal mail provider (gmail.com, gmx.de, ...): nothing to look up. */
  personal: boolean
  institution: { domain: string; name: string; ror_id: string; country: string | null; names: string[] } | null
}
