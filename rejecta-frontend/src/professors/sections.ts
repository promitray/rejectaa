/**
 * Which Professor Profile sections have something to show for this researcher.
 *
 * The dashboard lists only these, so a profile never shows an empty "nothing found" section: what a source did not
 * have simply is not there. Kept apart from the section components so it loads without the charts.
 */
import type { ResearchInsights } from './research'

export type SectionKey = 'about' | 'interests' | 'grants' | 'news' | 'outputs' | 'collaborations' | 'impact' | 'achievements'

const CHECKS: Record<SectionKey, (r: ResearchInsights) => boolean> = {
  about: ({ about: a }) =>
    Boolean(
      a.biography ||
        a.current_positions.length ||
        a.previous_positions.length ||
        a.education.length ||
        a.qualifications.length ||
        a.websites.length ||
        a.last_seen_institution,
    ),
  interests: ({ interests: i }) => Boolean(i.topics.length || i.keywords.length || i.scholar_interests.length),
  grants: ({ grants }) => Boolean(grants?.items.length),
  news: ({ updates }) => Boolean(updates?.items.length),
  outputs: ({ outputs }) => Boolean(outputs && (outputs.datasets.length || outputs.software.length || outputs.trials.length)),
  collaborations: ({ collaborations }) => Boolean(collaborations.coauthors.length),
  impact: ({ impact }) => Boolean(impact.top_papers.length || impact.citations_per_year.length),
  achievements: ({ achievements: a }) =>
    Boolean(a.distinctions.length || a.services.length || a.memberships.length || a.invited_positions.length || a.peer_reviews),
}

export function hasSection(section: SectionKey, research: ResearchInsights | null | undefined): boolean {
  return Boolean(research) && CHECKS[section](research as ResearchInsights)
}
