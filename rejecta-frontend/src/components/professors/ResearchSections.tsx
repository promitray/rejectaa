/**
 * The Professor Profile sections beyond publication counts. Loaded on demand (the charts pull in Recharts). Sources are
 * named only behind the "i". The dashboard opens a section only when it has data (professors/sections.ts), and inside a
 * section a part with nothing in it is left out rather than shown as "not found".
 */
import type { ReactElement, ReactNode } from 'react'
import { Bar, BarChart, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type {
  Achievements,
  Activity,
  Affiliation,
  Collaborations,
  Grant,
  Grants,
  Impact,
  Interests,
  Outputs,
  ResearchObject,
  ResearchInsights,
  SourceRef,
  Update,
  Updates,
  About as AboutData,
} from '../../professors/research'
import type { SectionKey } from '../../professors/sections'
import type { ProfessorDetail } from '../../professors/types'
import SourceInfo from './SourceInfo'


const nf = new Intl.NumberFormat('en')
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const pct = (value: number): string => `${Math.round(value * 100)}%`
const SERIES_COLORS = ['#551eaa', '#ff785a', '#321e46', '#c0871b', '#c3a5ff']
const OTHER_COLOR = '#a49cb8'
const tooltipStyle = { fontSize: 12, borderRadius: 8, border: '1px solid #e5e7eb', boxShadow: '0 1px 2px rgba(0,0,0,0.06)' }

let regionNames: Intl.DisplayNames | null = null
function countryName(code: string | null): string {
  if (!code) return ''
  try {
    regionNames ??= new Intl.DisplayNames(['en'], { type: 'region' })
    return regionNames.of(code.toUpperCase()) ?? code
  } catch {
    return code
  }
}

export default function ResearchSection({
  section,
  profile,
}: {
  section: SectionKey
  profile: ProfessorDetail
}): ReactElement | null {
  const research = profile.research
  if (!research) return null
  switch (section) {
    case 'about':
      return <AboutSection about={research.about} />
    case 'interests':
      return <InterestsSection interests={research.interests} />
    case 'collaborations':
      return <CollaborationsSection collab={research.collaborations} />
    case 'impact':
      return <ImpactSection impact={research.impact} />
    case 'outputs':
      return research.outputs ? <OutputsSection outputs={research.outputs} /> : null
    case 'news':
      return research.updates ? <UpdatesSection updates={research.updates} /> : null
    case 'grants':
      return research.grants ? <GrantsSection grants={research.grants} /> : null
    case 'achievements':
      return <AchievementsSection achievements={research.achievements} />
  }
}

// --- building blocks -------------------------------------------------------------------------------------------

function Card({
  title,
  sources = [],
  aside,
  children,
}: {
  title: string
  sources?: SourceRef[]
  aside?: ReactNode
  children: ReactNode
}): ReactElement {
  return (
    <section className="card p-5" aria-label={title}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-serif text-lg font-semibold">{title}</h3>
        <span className="flex shrink-0 items-center gap-2">
          {aside}
          <SourceInfo sources={sources} />
        </span>
      </div>
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Heading({ children }: { children: ReactNode }): ReactElement {
  return <h4 className="mt-5 text-xs font-semibold uppercase tracking-wide text-gray-600 first:mt-0">{children}</h4>
}

function Chips({ items, tone = 'lav' }: { items: string[]; tone?: 'lav' | 'coral' | 'gray' }): ReactElement {
  const tones = { lav: 'bg-lav-bg text-primary-700', coral: 'bg-orange-50 text-coral-dark', gray: 'bg-gray-100 text-gray-700' }
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {items.map((item) => (
        <span key={item} className={`rounded-full px-2.5 py-1 text-xs ${tones[tone]}`}>
          {item}
        </span>
      ))}
    </div>
  )
}

function Stat({ value, label, hint }: { value: string; label: string; hint?: string }): ReactElement {
  return (
    <div className="rounded-lg bg-paper px-3 py-2.5" title={hint}>
      <dd className="text-xl font-semibold tabular-nums text-gray-900">{value}</dd>
      <dt className="text-xs text-gray-600">{label}</dt>
    </div>
  )
}

function years(from: number | null, to: number | null, current: boolean): string {
  if (!from && !to) return current ? 'Current' : ''
  return `${from ?? '…'} – ${current ? 'present' : (to ?? '…')}`
}

function PositionList({ items }: { items: Affiliation[] }): ReactElement {
  return (
    <ul className="mt-2 space-y-2.5">
      {items.map((item, index) => (
        <li key={`${item.organization}-${index}`} className="flex gap-3">
          <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.current ? 'bg-coral' : 'bg-gray-300'}`} aria-hidden="true" />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-gray-900">
              {[item.role, item.department].filter(Boolean).join(', ') || item.organization}
            </span>
            <span className="block text-xs text-gray-600">
              {item.role || item.department ? item.organization : null}
              {item.city || item.country ? `${item.role || item.department ? ' · ' : ''}${[item.city, countryName(item.country)].filter(Boolean).join(', ')}` : null}
            </span>
            <span className="block text-xs tabular-nums text-gray-500">{years(item.start_year, item.end_year, item.current)}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

// --- About -------------------------------------------------------------------------------------------------------

function AboutSection({ about }: { about: AboutData }): ReactElement {
  return (
    <Card title="About" sources={about.sources}>
      {about.biography ? (
        <>
          <Heading>In their own words</Heading>
          <p className="mt-2 whitespace-pre-line text-sm leading-6 text-gray-800">{about.biography}</p>
        </>
      ) : null}

      {about.current_positions.length ? (
        <>
          <Heading>Current position</Heading>
          <PositionList items={about.current_positions} />
        </>
      ) : about.last_seen_institution ? (
        <>
          <Heading>Institution</Heading>
          <p className="mt-2 text-sm text-gray-800">{about.last_seen_institution}</p>
          <p className="text-xs text-gray-500">As on the most recent papers. This is not confirmed as the current employer.</p>
        </>
      ) : null}

      {about.previous_positions.length ? (
        <>
          <Heading>Previous positions</Heading>
          <PositionList items={about.previous_positions} />
        </>
      ) : null}

      {about.education.length || about.qualifications.length ? (
        <>
          <Heading>Education and qualifications</Heading>
          <PositionList items={[...about.education, ...about.qualifications]} />
        </>
      ) : null}

      {about.websites.length ? (
        <>
          <Heading>Websites</Heading>
          <ul className="mt-2 space-y-1">
            {about.websites.map((site) => (
              <li key={site.url}>
                <a href={site.url} target="_blank" rel="noreferrer noopener" className="text-sm font-medium text-primary-700 hover:underline">
                  {site.name} ↗
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Card>
  )
}

// --- Research interests ------------------------------------------------------------------------------------------

function InterestsSection({ interests }: { interests: Interests }): ReactElement {
  const data = interests.years.map((year, i) => {
    const point: Record<string, number> = { year }
    for (const series of interests.evolution) point[series.name] = series.counts[i] ?? 0
    return point
  })
  const leading = interests.topics[0]?.works ?? 1

  return (
    <Card
      title="Research interests"
      sources={interests.sources}
      aside={interests.works_analysed ? <span className="text-xs text-gray-500">{interests.works_analysed} recent papers analysed</span> : null}
    >

      {interests.topics.length ? (
        <>
          <Heading>Main research topics</Heading>
          <ul className="mt-2 space-y-2">
            {interests.topics.map((topic) => (
              <li key={topic.name}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate text-gray-800" title={topic.name}>
                    {topic.name}
                    {interests.emerging.includes(topic.name) ? (
                      <span className="ml-2 rounded-full bg-orange-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-coral-dark">rising</span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-gray-500">
                    {topic.works} papers · {pct(topic.share)}
                  </span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-gray-100">
                  <div className="h-1.5 rounded-full bg-primary-700" style={{ width: `${Math.max(4, (topic.works / leading) * 100)}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {interests.fields.length ? (
        <>
          <Heading>Research areas</Heading>
          <Chips items={interests.fields.map((f) => `${f.name} · ${pct(f.share)}`)} tone="gray" />
        </>
      ) : null}

      {interests.emerging.length ? (
        <>
          <Heading>Emerging interests</Heading>
          <p className="mt-1 text-xs text-gray-500">Clearly more frequent in the last two years than before.</p>
          <Chips items={interests.emerging} tone="coral" />
        </>
      ) : null}

      {data.length && interests.evolution.length ? (
        <>
          <Heading>How the research has moved</Heading>
          <p className="mt-1 text-xs text-gray-500">Papers per year on each main topic.</p>
          <div className="mt-2" role="img" aria-label={`Papers per year by topic, ${interests.years[0]} to ${interests.years[interests.years.length - 1]}`}>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                <XAxis dataKey="year" tick={{ fontSize: 11 }} tickLine={false} />
                <YAxis allowDecimals={false} width={32} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: '#f3f4f6' }} contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
                {interests.evolution.map((series, i) => (
                  <Bar
                    key={series.name}
                    dataKey={series.name}
                    fill={series.name === 'Other' ? OTHER_COLOR : SERIES_COLORS[i % SERIES_COLORS.length]}
                    radius={[3, 3, 0, 0]}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      ) : null}

      {interests.keywords.length ? (
        <>
          <Heading>Keywords they list</Heading>
          <Chips items={interests.keywords} />
        </>
      ) : null}
      {interests.scholar_interests.length ? (
        <>
          <Heading>Interests on their citation profile</Heading>
          <Chips items={interests.scholar_interests} />
        </>
      ) : null}
    </Card>
  )
}

// --- Collaborations ----------------------------------------------------------------------------------------------

function CollaborationsSection({ collab }: { collab: Collaborations }): ReactElement {
  const topInstitution = collab.institutions[0]?.joint_works ?? 1
  return (
    <Card
      title="Collaborations"
      sources={collab.sources}
      aside={<span className="text-xs text-gray-500">{collab.works_analysed} recent papers analysed</span>}
    >
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Stat value={nf.format(collab.coauthors.length)} label="Frequent co-authors shown" />
        {collab.international_share !== null ? (
          <Stat value={pct(collab.international_share)} label="Papers with co-authors abroad" />
        ) : null}
        {collab.countries.length ? <Stat value={nf.format(collab.countries.length)} label="Partner countries" /> : null}
      </dl>

      <Heading>Frequent co-authors</Heading>
      <p className="mt-1 text-xs text-gray-500">People who wrote papers with them. Co-authorship is not a formal partnership.</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-gray-500">
              <th className="pb-2 font-medium">Name</th>
              <th className="pb-2 font-medium">Institution</th>
              <th className="pb-2 text-right font-medium">Joint papers</th>
              <th className="pb-2 text-right font-medium">Latest</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {collab.coauthors.map((person) => (
              <tr key={person.openalex_id ?? person.name}>
                <td className="py-2 pr-3 font-medium text-gray-900">{person.name}</td>
                <td className="py-2 pr-3 text-gray-600">
                  {person.institution ?? '—'}
                  {person.country ? <span className="text-gray-500"> · {countryName(person.country)}</span> : null}
                </td>
                <td className="py-2 text-right tabular-nums">{person.joint_works}</td>
                <td className="py-2 text-right tabular-nums text-gray-500">{person.last_year ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {collab.institutions.length ? (
        <>
          <Heading>Collaborating institutions</Heading>
          <ul className="mt-2 space-y-2">
            {collab.institutions.map((inst) => (
              <li key={inst.ror ?? inst.name}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate text-gray-800">
                    {inst.name}
                    {inst.country ? <span className="text-xs text-gray-500"> · {countryName(inst.country)}</span> : null}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-gray-500">{inst.joint_works} papers</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-gray-100">
                  <div className="h-1.5 rounded-full bg-coral" style={{ width: `${Math.max(4, (inst.joint_works / topInstitution) * 100)}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {collab.countries.length ? (
        <>
          <Heading>International partners{collab.home_country ? ` (outside ${countryName(collab.home_country)})` : ''}</Heading>
          <Chips items={collab.countries.map((c) => `${countryName(c.country)} · ${c.joint_works}`)} tone="gray" />
        </>
      ) : null}
    </Card>
  )
}

// --- Impact ------------------------------------------------------------------------------------------------------

function ImpactSection({ impact }: { impact: Impact }): ReactElement {
  const growth = impact.growth
  return (
    <Card title="Research impact" sources={impact.sources}>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {impact.recent_3y_citations !== null ? (
          <Stat value={compact.format(impact.recent_3y_citations)} label="Citations, last 3 years" />
        ) : null}
        {growth !== null ? (
          <Stat value={`${growth > 0 ? '+' : ''}${Math.round(growth * 100)}%`} label="Against the 3 years before" />
        ) : null}
        {impact.open_access_share !== null ? <Stat value={pct(impact.open_access_share)} label="Open access papers" /> : null}
        {impact.mean_fwci !== null ? (
          <Stat
            value={impact.mean_fwci.toFixed(2)}
            label="Field-weighted impact"
            hint="Citations compared with papers of the same field, year and type. 1.00 is the world average."
          />
        ) : null}
      </dl>
      {impact.mean_fwci !== null ? (
        <p className="mt-1.5 text-xs text-gray-500">Field-weighted impact: 1.00 is the world average for papers of the same field and year.</p>
      ) : null}

      {impact.citations_per_year.length ? (
        <>
          <Heading>Citations per year</Heading>
          <div className="mt-2" role="img" aria-label="Citations received per year">
            <ResponsiveContainer width="100%" height={170}>
              <BarChart data={impact.citations_per_year} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                <XAxis dataKey="year" tick={{ fontSize: 11 }} tickLine={false} />
                <YAxis width={40} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v: number) => compact.format(v)} />
                <Tooltip cursor={{ fill: '#f3f4f6' }} contentStyle={tooltipStyle} formatter={(v: number) => [nf.format(v), 'Citations']} />
                <Bar dataKey="count" fill="#ff785a" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      ) : null}

      {impact.top_papers.length ? (
        <>
          <Heading>Most cited papers</Heading>
          <ol className="mt-1 divide-y divide-gray-100">
            {impact.top_papers.map((paper, index) => (
              <li key={`${index}-${paper.title}`} className="flex items-start justify-between gap-3 py-2.5">
                <span className="min-w-0 text-sm">
                  {paper.url ? (
                    <a href={paper.url} target="_blank" rel="noreferrer noopener" className="font-medium text-gray-900 hover:text-primary-700 hover:underline">
                      {paper.title}
                    </a>
                  ) : (
                    <span className="font-medium text-gray-900">{paper.title}</span>
                  )}
                  <span className="block text-xs text-gray-500">
                    {[paper.venue, paper.year].filter(Boolean).join(' · ')}
                    {paper.open_access ? <span className="ml-2 rounded bg-green-50 px-1.5 py-0.5 text-[10px] font-semibold text-green-700">Open access</span> : null}
                  </span>
                </span>
                <span className="shrink-0 text-xs tabular-nums text-gray-600">{nf.format(paper.citations)} cited</span>
              </li>
            ))}
          </ol>
        </>
      ) : null}

      {impact.topic_impact.length ? (
        <>
          <Heading>Citations by topic (recent papers)</Heading>
          <ul className="mt-2 space-y-1.5 text-sm">
            {impact.topic_impact.map((topic) => (
              <li key={topic.name} className="flex items-baseline justify-between gap-2">
                <span className="truncate text-gray-800">{topic.name}</span>
                <span className="shrink-0 text-xs tabular-nums text-gray-500">
                  {nf.format(topic.citations)} citations · {topic.works} papers
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

    </Card>
  )
}

// --- Research output ------------------------------------------------------------------------------------------------

function ObjectList({ items }: { items: ResearchObject[] }): ReactElement {
  return (
    <ul className="mt-2 divide-y divide-gray-100">
      {items.map((item) => (
        <li key={item.doi ?? `${item.title}-${item.year}`} className="flex items-start justify-between gap-3 py-2.5">
          <span className="min-w-0 text-sm">
            {item.url ? (
              <a href={item.url} target="_blank" rel="noreferrer noopener" className="font-medium text-gray-900 hover:text-primary-700 hover:underline">
                {item.title}
              </a>
            ) : (
              <span className="font-medium text-gray-900">{item.title}</span>
            )}
            <span className="block text-xs text-gray-500">
              {[item.repository, item.year, item.versions > 1 ? `${item.versions} versions` : null].filter(Boolean).join(' · ')}
            </span>
          </span>
          <span className="shrink-0 text-right text-xs tabular-nums text-gray-600">
            {item.views ? <span className="block">{nf.format(item.views)} views</span> : null}
            {item.downloads ? <span className="block">{nf.format(item.downloads)} downloads</span> : null}
            {item.citations ? <span className="block">{nf.format(item.citations)} cited</span> : null}
          </span>
        </li>
      ))}
    </ul>
  )
}

const TRIAL_STATUS: Record<string, string> = {
  RECRUITING: 'Recruiting',
  ACTIVE_NOT_RECRUITING: 'Active, not recruiting',
  NOT_YET_RECRUITING: 'Not yet recruiting',
  ENROLLING_BY_INVITATION: 'Enrolling by invitation',
  COMPLETED: 'Completed',
  TERMINATED: 'Terminated',
  WITHDRAWN: 'Withdrawn',
  SUSPENDED: 'Suspended',
}

function OutputsSection({ outputs }: { outputs: Outputs }): ReactElement {
  const total = outputs.types.reduce((sum, t) => sum + t.count, 0)
  return (
    <Card title="Research output" sources={outputs.sources}>
      {outputs.types.length ? (
        <>
          <Heading>Output by type</Heading>
          <ul className="mt-2 space-y-2">
            {outputs.types.map((t) => (
              <li key={t.type}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="text-gray-800">{t.label}</span>
                  <span className="text-xs tabular-nums text-gray-500">{nf.format(t.count)}</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-gray-100">
                  <div className="h-1.5 rounded-full bg-primary-700" style={{ width: `${Math.max(3, (t.count / Math.max(1, total)) * 100)}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {outputs.datasets.length ? (
        <>
          <Heading>Datasets ({outputs.datasets.length})</Heading>
          <ObjectList items={outputs.datasets} />
        </>
      ) : null}

      {outputs.software.length ? (
        <>
          <Heading>Software ({outputs.software.length})</Heading>
          <ObjectList items={outputs.software} />
        </>
      ) : null}

      {outputs.trials.length ? (
        <>
          <Heading>Clinical trials ({outputs.trials.length})</Heading>
          <p className="mt-1 text-xs text-gray-500">Trials that list an official with their name at one of their institutions.</p>
          <ul className="mt-2 space-y-2.5">
            {outputs.trials.map((trial) => (
              <li key={trial.nct_id} className="rounded-xl border border-gray-200 p-3">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {trial.status ? (
                    <span className="rounded-full bg-gray-100 px-2 py-0.5 font-semibold text-gray-700">{TRIAL_STATUS[trial.status] ?? trial.status}</span>
                  ) : null}
                  {trial.role ? <span className="rounded-full bg-plum px-2 py-0.5 font-semibold text-white">{trial.role}</span> : null}
                  <span className="font-mono text-gray-500">{trial.nct_id}</span>
                </div>
                <a href={trial.url} target="_blank" rel="noreferrer noopener" className="mt-1.5 block text-sm font-medium text-gray-900 hover:text-primary-700 hover:underline">
                  {trial.title}
                </a>
                <p className="text-xs text-gray-600">
                  {[trial.affiliation, trial.sponsor ? `Sponsor: ${trial.sponsor}` : null, trial.start ? `Started ${trial.start}` : null].filter(Boolean).join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Card>
  )
}

// --- Latest updates ------------------------------------------------------------------------------------------------

const UPDATE_KIND: Record<Update['kind'], { label: string; tone: string }> = {
  paper: { label: 'New paper', tone: 'bg-lav-bg text-primary-700' },
  grant: { label: 'New grant', tone: 'bg-green-50 text-green-700' },
  award: { label: 'Award', tone: 'bg-amber-50 text-amber-800' },
  position: { label: 'New position', tone: 'bg-orange-50 text-coral-dark' },
}

function eventDate(update: Update): string {
  if (update.date_precision === 'year') return update.event_date
  return new Date(`${update.event_date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

function monthKey(update: Update): string {
  if (update.date_precision === 'year') return update.event_date
  return new Date(`${update.event_date}T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

function UpdatesSection({ updates }: { updates: Updates }): ReactElement {
  const groups: { key: string; items: Update[] }[] = []
  for (const item of updates.items) {
    const key = monthKey(item)
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.items.push(item)
    else groups.push({ key, items: [item] })
  }
  return (
    <Card
      title="Latest updates"
      sources={updates.sources}
      aside={<span className="text-xs text-gray-500">Last 12 months</span>}
    >
      <p className="text-xs text-gray-500">
        Dated by when it happened. A development that appears in a record late keeps its real date.
      </p>
      {groups.map((group) => (
        <div key={group.key}>
          <Heading>{group.key}</Heading>
          <ol className="mt-2 space-y-3 border-l-2 border-lav pl-4">
            {group.items.map((item) => {
              const kind = UPDATE_KIND[item.kind]
              return (
                <li key={item.id} className="relative">
                  <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-primary-700" aria-hidden="true" />
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={`rounded-full px-2 py-0.5 font-semibold ${kind.tone}`}>{kind.label}</span>
                    <span className="tabular-nums text-gray-500">{eventDate(item)}</span>
                  </div>
                  <p className="mt-1 text-sm font-medium text-gray-900">
                    {item.url ? (
                      <a href={item.url} target="_blank" rel="noreferrer noopener" className="hover:text-primary-700 hover:underline">
                        {item.title}
                      </a>
                    ) : (
                      item.title
                    )}
                  </p>
                  {item.detail ? <p className="text-xs text-gray-600">{item.detail}</p> : null}
                  {item.related.length ? (
                    <p className="mt-0.5 text-xs text-gray-500">Research: {item.related.join(', ')}</p>
                  ) : null}
                </li>
              )
            })}
          </ol>
        </div>
      ))}
    </Card>
  )
}

// --- Projects and grants ---------------------------------------------------------------------------------------------

const ROLE: Record<Grant['role'], string> = {
  lead: 'Lead investigator',
  co_lead: 'Co-lead investigator',
  investigator: 'Co-investigator',
  not_stated: '',
}
const STATUS: Record<Grant['status'], { label: string; tone: string }> = {
  active: { label: 'Active', tone: 'bg-green-50 text-green-700' },
  upcoming: { label: 'Starting soon', tone: 'bg-lav-bg text-primary-700' },
  completed: { label: 'Completed', tone: 'bg-gray-100 text-gray-700' },
  unknown: { label: 'Dates not given', tone: 'bg-gray-100 text-gray-500' },
}

function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount)
  } catch {
    return `${nf.format(Math.round(amount))} ${currency}`
  }
}

function GrantCard({ grant }: { grant: Grant }): ReactElement {
  const status = STATUS[grant.status]
  const period = grant.start_year || grant.end_year ? `${grant.start_year ?? '…'} – ${grant.end_year ?? '…'}` : null
  return (
    <li className="rounded-xl border border-gray-200 p-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${status.tone}`}>{status.label}</span>
        {ROLE[grant.role] ? (
          <span className="rounded-full bg-plum px-2 py-0.5 text-[11px] font-semibold text-white">{ROLE[grant.role]}</span>
        ) : null}
        {grant.funding_type && grant.funding_type !== 'research' ? (
          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] capitalize text-gray-700">{grant.funding_type}</span>
        ) : null}
      </div>
      <p className="mt-2 font-serif text-base font-semibold leading-snug text-gray-900">{grant.title ?? `Grant ${grant.award_number}`}</p>
      <p className="mt-1 text-xs text-gray-600">
        {[grant.funder, grant.scheme, grant.award_number && grant.title ? `No. ${grant.award_number}` : null, period].filter(Boolean).join(' · ')}
      </p>
      {grant.summary ? (
        <details className="mt-2 text-sm text-gray-700">
          <summary className="cursor-pointer text-xs font-semibold text-primary-700">Project summary</summary>
          <p className="mt-1 leading-6">{grant.summary}</p>
        </details>
      ) : null}
      <dl className="mt-3 grid gap-x-4 gap-y-1 text-xs text-gray-600 sm:grid-cols-2">
        {grant.amount !== null && grant.currency ? (
          <div>
            <dt className="inline text-gray-500">Total award: </dt>
            <dd className="inline font-semibold tabular-nums text-gray-900">{money(grant.amount, grant.currency)}</dd>
          </div>
        ) : null}
        {grant.lead_institution ? (
          <div>
            <dt className="inline text-gray-500">Lead institution: </dt>
            <dd className="inline">{grant.lead_institution}</dd>
          </div>
        ) : null}
        {grant.colleagues.length ? (
          <div className="sm:col-span-2">
            <dt className="inline text-gray-500">With: </dt>
            <dd className="inline">{grant.colleagues.join(', ')}</dd>
          </div>
        ) : null}
        {grant.own_papers ? (
          <div>
            <dt className="inline text-gray-500">Their papers acknowledging it: </dt>
            <dd className="inline tabular-nums">{grant.own_papers}</dd>
          </div>
        ) : null}
        {grant.funded_outputs ? (
          <div>
            <dt className="inline text-gray-500">All linked outputs: </dt>
            <dd className="inline tabular-nums">{grant.funded_outputs}</dd>
          </div>
        ) : null}
      </dl>
      {grant.project_url ? (
        <a href={grant.project_url} target="_blank" rel="noreferrer noopener" className="mt-2 inline-block text-xs font-semibold text-primary-700 hover:underline">
          Project page ↗
        </a>
      ) : null}
    </li>
  )
}

const GRANT_GROUPS: { kind: Grant['kind']; title: string; note: string }[] = [
  { kind: 'investigator', title: 'Grants they hold or work on', note: 'The funder names them as an investigator.' },
  { kind: 'self_reported', title: 'Grants they list', note: 'Listed by the researcher on their own record.' },
  {
    kind: 'acknowledged',
    title: 'Grants acknowledged in their papers',
    note: 'Their papers thank these grants. The records do not say who held them, so no role or amount is shown.',
  },
]

function GrantsSection({ grants }: { grants: Grants }): ReactElement {
  return (
    <Card
      title="Projects and grants"
      sources={grants.sources}
      aside={<span className="text-xs text-gray-500">{grants.items.length} grants</span>}
    >
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {grants.active ? <Stat value={nf.format(grants.active)} label="Active" /> : null}
        {grants.completed ? <Stat value={nf.format(grants.completed)} label="Completed" /> : null}
        {grants.as_lead ? <Stat value={nf.format(grants.as_lead)} label="As lead investigator" /> : null}
        {grants.funders.length ? <Stat value={nf.format(grants.funders.length)} label="Funders" /> : null}
      </dl>
      {grants.funders.length ? <Chips items={grants.funders.map((f) => `${f.funder} · ${f.grants}`)} tone="gray" /> : null}

      {GRANT_GROUPS.map((group) => {
        const items = grants.items.filter((g) => g.kind === group.kind)
        if (!items.length) return null
        return (
          <div key={group.kind}>
            <Heading>
              {group.title} ({items.length})
            </Heading>
            <p className="mt-1 text-xs text-gray-500">{group.note}</p>
            <ul className="mt-2 space-y-2.5">
              {items.map((grant) => (
                <GrantCard key={grant.id} grant={grant} />
              ))}
            </ul>
          </div>
        )
      })}
      <p className="mt-4 text-xs text-gray-500">{grants.note}</p>
    </Card>
  )
}

// --- Achievements --------------------------------------------------------------------------------------------------

function ActivityList({ items }: { items: Activity[] }): ReactElement {
  return (
    <ul className="mt-2 space-y-2">
      {items.map((item, index) => (
        <li key={`${item.title}-${index}`} className="text-sm">
          <span className="font-medium text-gray-900">
            {item.url ? (
              <a href={item.url} target="_blank" rel="noreferrer noopener" className="hover:text-primary-700 hover:underline">
                {item.title}
              </a>
            ) : (
              item.title
            )}
          </span>
          <span className="block text-xs text-gray-600">
            {[item.organization !== item.title ? item.organization : null, years(item.start_year, item.end_year, false)]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </li>
      ))}
    </ul>
  )
}

function AchievementsSection({ achievements }: { achievements: Achievements }): ReactElement {
  const groups: [string, Activity[], string?][] = [
    ['Awards and distinctions', achievements.distinctions],
    ['Editorial roles and service', achievements.services],
    ['Memberships', achievements.memberships],
    ['Invited positions', achievements.invited_positions],
  ]
  const shown = groups.filter(([, items]) => items.length)
  return (
    <Card title="Achievements and activities" sources={achievements.sources}>
      {achievements.peer_reviews ? (
        <dl className="mb-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Stat value={nf.format(achievements.peer_reviews)} label="Peer reviews recorded" />
        </dl>
      ) : null}
      {shown.map(([title, items, note]) => (
        <div key={title}>
          <Heading>{title}</Heading>
          {note ? <p className="mt-1 text-xs text-gray-500">{note}</p> : null}
          <ActivityList items={items} />
        </div>
      ))}
    </Card>
  )
}

// --- Coverage (overview) --------------------------------------------------------------------------------------------

const COVERAGE_LABEL: Record<string, string> = {
  OpenAlex: 'Publication record',
  ORCID: 'Works the researcher listed',
  'Google Scholar': 'Citation profile',
}

/** How many records each source holds, so a missing source is never read as "no publications". */
export function CoverageCard({ research }: { research: ResearchInsights }): ReactElement | null {
  // Only sources that hold records; with fewer than two there is nothing to compare.
  const rows = research.coverage.sources.filter((row) => row.records !== null && row.records > 0)
  if (rows.length < 2) return null
  const sources: SourceRef[] = [...research.about.sources, ...research.interests.sources].filter(
    (s, i, all) => all.findIndex((o) => o.name === s.name) === i,
  )
  return (
    <Card title="Publication data coverage" sources={sources}>
      <dl className="grid gap-2 sm:grid-cols-3">
        {rows.map((row) => (
          <div key={row.source} className="rounded-lg bg-paper px-3 py-2.5">
            <dt className="text-xs text-gray-600">{COVERAGE_LABEL[row.source] ?? row.source}</dt>
            <dd className="text-lg font-semibold tabular-nums text-gray-900">
              {`${nf.format(row.records ?? 0)} records`}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-gray-500">{research.coverage.note}</p>
    </Card>
  )
}
