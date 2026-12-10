/** Mirrors rejecta-api/services/professors/research.py: the profile sections beyond publication counts. */

export interface SourceRef {
  name: 'ORCID' | 'OpenAlex' | 'Google Scholar' | 'DataCite' | 'ClinicalTrials.gov'
  url: string | null
  retrieved_at: string
  /** Who says it: the researcher, an index, or Rejecta's own calculation. */
  kind: 'self_reported' | 'indexed' | 'derived'
  confidence: 'high' | 'medium' | 'low'
  note: string | null
}

export interface Affiliation {
  organization: string
  department: string | null
  role: string | null
  city: string | null
  country: string | null
  start_year: number | null
  end_year: number | null
  current: boolean
  url: string | null
}

export interface About {
  /** The researcher's own words from ORCID. Never generated. */
  biography: string | null
  current_positions: Affiliation[]
  previous_positions: Affiliation[]
  education: Affiliation[]
  qualifications: Affiliation[]
  websites: { name: string; url: string }[]
  /** The institution on the latest papers. Not necessarily the current employer. */
  last_seen_institution: string | null
  sources: SourceRef[]
}

export interface TopicShare {
  name: string
  field: string | null
  works: number
  share: number
}

export interface Interests {
  topics: TopicShare[]
  fields: TopicShare[]
  emerging: string[]
  years: number[]
  evolution: { name: string; counts: number[] }[]
  keywords: string[]
  scholar_interests: string[]
  works_analysed: number
  sources: SourceRef[]
}

export interface Coauthor {
  name: string
  openalex_id: string | null
  orcid: string | null
  institution: string | null
  country: string | null
  joint_works: number
  last_year: number | null
}

export interface Collaborations {
  coauthors: Coauthor[]
  institutions: { name: string; ror: string | null; country: string | null; joint_works: number }[]
  countries: { country: string; joint_works: number }[]
  home_country: string | null
  international_share: number | null
  works_analysed: number
  sources: SourceRef[]
}

export interface Paper {
  title: string
  year: number | null
  venue: string | null
  citations: number
  doi: string | null
  url: string | null
  open_access: boolean
  fwci: number | null
}

export interface Impact {
  citations_per_year: { year: number; count: number }[]
  recent_3y_citations: number | null
  previous_3y_citations: number | null
  growth: number | null
  top_papers: Paper[]
  open_access_share: number | null
  mean_fwci: number | null
  topic_impact: { name: string; works: number; citations: number }[]
  works_analysed: number
  sources: SourceRef[]
}

export interface Activity {
  kind: 'distinction' | 'membership' | 'service' | 'invited_position' | 'funding'
  title: string
  organization: string | null
  role: string | null
  start_year: number | null
  end_year: number | null
  url: string | null
}

export interface Achievements {
  distinctions: Activity[]
  memberships: Activity[]
  services: Activity[]
  invited_positions: Activity[]
  fundings: Activity[]
  peer_reviews: number
  sources: SourceRef[]
}

export interface Coverage {
  sources: { source: SourceRef['name']; records: number | null; note: string }[]
  note: string
}

/** Mirrors rejecta-api/services/professors/grants.py. */
export interface Grant {
  id: string
  title: string | null
  summary: string | null
  funder: string | null
  scheme: string | null
  funding_type: string | null
  award_number: string | null
  /** investigator: the funder names the researcher. acknowledged: their papers thank it. self_reported: their ORCID. */
  kind: 'investigator' | 'acknowledged' | 'self_reported'
  role: 'lead' | 'co_lead' | 'investigator' | 'not_stated'
  status: 'active' | 'completed' | 'upcoming' | 'unknown'
  start_year: number | null
  end_year: number | null
  /** Total award as published by the funder, only on grants that name the researcher. */
  amount: number | null
  currency: string | null
  project_url: string | null
  lead_institution: string | null
  colleagues: string[]
  own_papers: number
  funded_outputs: number | null
  topic: string | null
}

export interface Grants {
  items: Grant[]
  active: number
  completed: number
  as_lead: number
  funders: { funder: string; grants: number }[]
  note: string
  sources: SourceRef[]
}

/** A dated development. ``event_date`` is when it happened; ``first_seen`` is when Rejecta first saw it. */
export interface Update {
  id: string
  kind: 'paper' | 'grant' | 'award' | 'position'
  title: string
  detail: string | null
  /** ISO date, or "YYYY" when only the year is known. */
  event_date: string
  date_precision: 'day' | 'year'
  first_seen: string
  url: string | null
  related: string[]
  source: SourceRef['name']
}

export interface Updates {
  items: Update[]
  window_days: number
  sources: SourceRef[]
}

/** Mirrors rejecta-api/services/professors/outputs.py. */
export interface ResearchObject {
  kind: 'dataset' | 'software'
  title: string
  repository: string | null
  year: number | null
  doi: string | null
  url: string | null
  versions: number
  views: number | null
  downloads: number | null
  citations: number | null
}

export interface Trial {
  nct_id: string
  title: string
  status: string | null
  start: string | null
  role: string | null
  affiliation: string | null
  sponsor: string | null
  url: string
}

export interface Outputs {
  types: { type: string; label: string; count: number }[]
  datasets: ResearchObject[]
  software: ResearchObject[]
  trials: Trial[]
  /** False: there was no institution to check trials against, so none were looked up. */
  trials_checked: boolean
  note: string
  sources: SourceRef[]
}

export interface ResearchInsights {
  /** Missing on profiles built before these sections were added. */
  outputs?: Outputs
  updates?: Updates
  grants?: Grants
  about: About
  interests: Interests
  collaborations: Collaborations
  impact: Impact
  achievements: Achievements
  coverage: Coverage
  retrieved_at: string
  warnings: string[]
}
