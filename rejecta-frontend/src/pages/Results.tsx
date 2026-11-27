import type { ReactElement, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { deleteDocument, downloadDocument, submitPaper, undoDocument } from '../api'
import Frowns from '../components/Frowns'
import ReportShortcuts, { OPEN_PANEL_EVENT } from '../components/ReportShortcuts'
import { useRejectaStore } from '../store'
import type {
  CitationResult,
  CitationStatus,
  ConsistencyReport,
  Disclosures,
  DocumentInfo,
  AbsenceAudit,
  Novelty,
  NoveltyContribution,
  NoveltyIntervention,
  NoveltyPlace,
  AnalysisResult,
  EvidenceLedgerSummary,
  LetterPoint,
  Mood,
  PublicationStatus,
  RejectionReason,
  RevisionComparison,
  ScoreChange,
  FixStep,
  SectionCheck,
  SectionScore,
} from '../types'

const VISIBLE_CITATIONS = 10

const MOOD_COPY: Record<Mood, { label: string; description: string; pill: string; text: string }> = {
  furious: {
    label: 'Furious',
    description: 'Desk rejection certain',
    pill: 'border-red-200 bg-red-50 text-red-700',
    text: 'text-red-600',
  },
  skeptical: {
    label: 'Skeptical',
    description: 'Desk rejection likely',
    pill: 'border-amber-200 bg-amber-50 text-amber-800',
    text: 'text-amber-600',
  },
  unimpressed: {
    label: 'Unimpressed',
    description: 'Significant problems',
    pill: 'border-gray-200 bg-gray-100 text-gray-700',
    text: 'text-gray-600',
  },
  neutral: {
    label: 'Neutral',
    description: 'Uncertain outcome',
    pill: 'border-gray-200 bg-gray-100 text-gray-700',
    text: 'text-gray-600',
  },
  interested: {
    label: 'Interested',
    description: 'Recommend for review',
    pill: 'border-green-200 bg-green-50 text-green-700',
    text: 'text-green-600',
  },
  delighted: {
    label: 'Delighted',
    description: 'Strong — accept likely',
    pill: 'border-green-200 bg-green-50 text-green-700',
    text: 'text-green-600',
  },
}

const SEVERITY_STYLE: Record<RejectionReason['severity'], { border: string; label: string; name: string }> = {
  desk_reject: {
    border: 'border-l-red-500 bg-red-50',
    label: 'text-red-700',
    name: 'Desk reject',
  },
  major: {
    border: 'border-l-amber-500 bg-amber-50',
    label: 'text-amber-800',
    name: 'Major',
  },
  minor: {
    border: 'border-l-gray-400 bg-gray-50',
    label: 'text-gray-600',
    name: 'Minor',
  },
}

const STATUS_BADGE: Record<CitationStatus, string> = {
  verified: 'bg-green-50 text-green-700',
  ghost: 'bg-red-50 text-red-700',
  unverified: 'bg-gray-100 text-gray-600',
}

/** What the report says should happen to the paper, as it stands. */
function verdictPill(analysis: AnalysisResult, retracted: boolean): { label: string; tone: string } {
  if (retracted) return { label: 'Retracted', tone: 'bg-red-50 text-red-700' }
  if (analysis.editor_decision === 'desk_reject') return { label: 'Likely desk-reject', tone: 'bg-red-50 text-red-700' }
  if (analysis.editor_decision === 'revise_first') return { label: 'Revise before review', tone: 'bg-amber-50 text-amber-700' }
  if (analysis.editor_decision === 'send_to_review') return { label: 'Ready for review', tone: 'bg-green-50 text-green-700' }
  return { label: MOOD_COPY[analysis.mood].description, tone: 'bg-gray-100 text-gray-700' }
}

// Scores at or above this read as polish suggestions, not warnings.
const SUGGESTION_SCORE = 75

const ARTICLE_TYPE_LABEL: Record<string, string> = {
  research_article: 'Full paper',
  communication: 'Communication',
  perspective: 'Perspective',
  review: 'Review article',
  mini_review: 'Mini-review',
  editorial: 'Editorial',
}

const IMPACT_AREA_LABEL: Record<string, string> = {
  novelty: 'Novelty',
  scientific_validity: 'Scientific validity',
  publication_potential: 'Publication potential',
}

const CRITERION_LABEL: Record<string, string> = {
  novelty: 'Novelty',
  rigor: 'Rigor',
  evidence_support: 'Evidence',
  clarity: 'Clarity',
  journal_fit: 'Journal fit',
  coverage_balance: 'Coverage & balance',
  critical_synthesis: 'Critical synthesis',
  outlook: 'Outlook',
  purpose: 'Purpose',
  context_accuracy: 'Context & accuracy',
  citation_integrity: 'Citation integrity',
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function citationMeta(item: CitationResult): string {
  const authors = item.authors ?? []
  const lead = authors.length > 2 ? `${authors[0]} et al.` : authors.join(', ')
  const venue = (item.venue ?? '').replace(/\s+/g, ' ').trim()
  const parts = [lead, venue, item.year ? String(item.year) : '', item.is_preprint ? 'preprint' : '']
  return parts.filter(Boolean).join(' · ') || truncate(item.raw, 140)
}

function sectionLabel(key: string): string {
  const spaced = key.replaceAll('_', ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function barClass(score: number): string {
  if (score < 50) return 'bg-red-500'
  if (score <= 70) return 'bg-amber-500'
  return 'bg-green-500'
}

function ringStroke(score: number): string {
  if (score <= 40) return '#d8503a'
  if (score <= 60) return '#c0871b'
  if (score <= 80) return '#2e9e6e'
  return '#2e9e6e'
}

export default function Results(): ReactElement {
  const navigate = useNavigate()
  const result = useRejectaStore((state) => state.result)
  const reset = useRejectaStore((state) => state.reset)
  const lastSubmission = useRejectaStore((state) => state.lastSubmission)
  const [rerunning, setRerunning] = useState(false)
  const [rerunError, setRerunError] = useState<string | null>(null)

  // "Run again": the same file and settings, analysed afresh instead of returning the earlier report.
  const runAgain = (): void => {
    if (!lastSubmission || rerunning) return
    const { file, journal, mode, email, articleType, keepCopy } = lastSubmission
    setRerunning(true)
    setRerunError(null)
    submitPaper(file, journal, mode, email, articleType, keepCopy, true)
      .then((data) => {
        useRejectaStore.getState().setResult(data)
        window.scrollTo({ top: 0 })
      })
      .catch((err: unknown) => setRerunError(err instanceof Error ? err.message : 'Analysis failed — please try again'))
      .finally(() => setRerunning(false))
  }

  useEffect(() => {
    if (!result) {
      navigate('/app', { replace: true })
    }
  }, [result, navigate])

  if (!result) {
    return <div className="px-4 py-16" />
  }

  const analysis = result.analysis
  const mood = MOOD_COPY[analysis.mood]
  const readerMode = result.meta.mode === 'b'
  const sectionEntries = Object.entries(analysis.sections)
  const typeLabel = analysis.paper_format ? ARTICLE_TYPE_LABEL[analysis.paper_format] : undefined
  const criteriaEntries = Object.entries(analysis.criteria ?? {})
  const notAssessed = analysis.not_assessed ?? []
  const groundingNotes = analysis.grounding_notes ?? []
  const derivedSections = result.meta.structure_mode === 'derived'
  const integrity = result.integrity ?? null
  const retracted = integrity?.status === 'retracted'
  // A published paper passed peer review: what the report raises are reviewer concerns, not rejection reasons.
  const published = integrity?.status === 'published' || integrity?.status === 'corrected'
  const consistencyReport = result.consistency ?? null
  const disclosures = result.disclosures ?? null
  const unverifiedConcerns = analysis.unverified_concerns ?? []
  const paperCopy = result.document ?? null
  // section name in the report -> section of the working copy, when it was found there
  const copySections = new Map((paperCopy?.sections ?? []).filter((s) => s.mapped).map((s) => [s.name, s.id]))

  const reasonsTitle = published ? 'Reviewer concerns' : 'Rejection reasons'
  const shortcuts = [
    { id: 'report-verdict', label: 'Editor’s verdict', show: true },
    { id: panelId('Section analysis'), label: 'Section analysis', show: true },
    { id: panelId(reasonsTitle), label: reasonsTitle, show: true },
    {
      id: panelId('Score breakdown'),
      label: 'Scores',
      show: criteriaEntries.length > 0 || notAssessed.length > 0 || groundingNotes.length > 0,
    },
    { id: panelId('Novelty assessment'), label: 'Novelty', show: true },
    { id: panelId('Citation Autopsy'), label: 'Citations', show: true },
    { id: panelId('Journal fit'), label: 'Journal fit', show: true },
    {
      id: panelId('Consistency check'),
      label: 'Consistency',
      show: Boolean(consistencyReport && consistencyReport.status !== 'not_applicable'),
    },
    {
      id: panelId('Disclosures'),
      label: 'Disclosures',
      show: Boolean(disclosures && (disclosures.competing_interests || disclosures.funding)),
    },
    { id: panelId('Unverified concerns'), label: 'Unverified', show: unverifiedConcerns.length > 0 },
    { id: panelId('Your editable paper'), label: 'Your paper', show: Boolean(paperCopy || result.document_note) },
  ].filter((item) => item.show)
  // the writing tools open with this report's journal and field
  const openTool = (path: string): void => {
    navigate(path, { state: { journal: result.journal.target, field: analysis.field ?? undefined } })
  }

  return (
    <div className="mx-auto max-w-5xl px-4 pb-14 pt-8 sm:px-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="eyebrow">Desk review</p>
          <h1 className="mt-1 break-words font-serif text-2xl font-semibold">
            {lastSubmission?.file.name ?? 'Your manuscript'}
          </h1>
          <p className="mt-1.5 text-[12.5px] text-gray-500">
            Target journal: <b className="text-gray-600">{result.journal.target}</b> · Mode:{' '}
            {readerMode ? 'Someone else’s paper' : 'My paper'} · {sectionEntries.length} sections ·{' '}
            {result.meta.references_found} references{typeLabel ? ` · ${typeLabel}` : ''}
          </p>
        </div>
        <button type="button" onClick={() => window.print()} className="btn btn-outline print:hidden">
          Export report
        </button>
      </div>

      <ReportShortcuts items={shortcuts} />

      <section id="report-verdict" className="card scroll-mt-32 overflow-hidden">
        <div className="p-5 sm:px-6">
        <div className="grid grid-cols-1 items-center gap-5 sm:grid-cols-[auto_1fr_auto]">
          <ScoreRing score={analysis.mood_score} />
          <div className="min-w-0">
            <p className="font-serif text-[22px]">
              Editorial mood: <span className={mood.text}>{mood.label.toLowerCase()}</span>
            </p>
            <p className="mt-1 text-[13.5px] text-gray-600">{analysis.verdict}</p>
          </div>
          <div className="text-center sm:text-right">
            <span className={`inline-block rounded-full px-3 py-1 text-[11px] font-bold ${verdictPill(analysis, retracted).tone}`}>
              {verdictPill(analysis, retracted).label}
            </span>
            <p className="mt-2 text-[11px] text-gray-500">as submitted</p>
          </div>
        </div>
        {result.meta.cached || lastSubmission ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
            <p className="text-xs text-gray-500">
              {result.meta.cached
                ? `You analysed this exact file with the same settings${formatWhen(result.meta.analysed_at)}. This is that report, so the same file always gets the same result.`
                : result.meta.analysed_at
                  ? `Analysed${formatWhen(result.meta.analysed_at)}.`
                  : null}
            </p>
            {lastSubmission ? (
              <button
                type="button"
                onClick={runAgain}
                disabled={rerunning}
                className="shrink-0 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-800 transition hover:border-lav disabled:opacity-50 print:hidden"
              >
                {rerunning ? 'Analysing again…' : '↻ Run again'}
              </button>
            ) : null}
          </div>
        ) : null}
        {rerunError ? <p className="mt-2 text-xs text-red-700">{rerunError}</p> : null}
        </div>
        <div className="border-t border-gray-200 bg-cream px-5 py-6 sm:px-[30px]">
          <div className="flex items-start justify-between gap-3">
            <h2 className="eyebrow">The oracle letter — what the editor would write</h2>
            <span className="shrink-0">
              <Frowns mood={analysis.mood} size={64} />
            </span>
          </div>
          <p className="mt-2 font-serif text-[15.5px] leading-[1.7] text-gray-800">{analysis.oracle_letter}</p>
          <p className="mt-4 font-serif italic text-gray-600">— Prof. Aldric Frowns, Editorial Board</p>
          <LetterBasis points={(analysis.letter_points ?? []).filter((p) => p.kind === 'letter')} />
        </div>
      </section>

      {integrity ? <IntegrityBanner integrity={integrity} /> : null}

      {result.revision ? <RevisionPanel revision={result.revision} /> : null}

      <div className="mt-5">
        <Panel title="Section analysis">
          <StructurePanel outline={analysis.outline ?? []} notes={analysis.structure_notes ?? []} />
          {analysis.evidence_ledger ? <LedgerPanel ledger={analysis.evidence_ledger} /> : null}
          {analysis.absence_audit ? <AbsenceAuditPanel audit={analysis.absence_audit} /> : null}
          {sectionEntries.length === 0 ? (
            <p className="text-sm text-gray-500">Section data not available</p>
          ) : (
            <div className="space-y-4">
              {derivedSections ? (
                <p className="text-xs text-gray-500">
                  This file has no standard section headings, so the sections below were identified from the content.
                </p>
              ) : null}
              {sectionEntries.map(([name, section]) => (
                <SectionRow
                  key={name}
                  name={name}
                  section={section}
                  readerMode={readerMode}
                  targetJournal={result.journal.target}
                  field={analysis.field}
                  copy={paperCopy && copySections.has(name) ? { documentId: paperCopy.id, sectionId: copySections.get(name) as string } : null}
                />
              ))}
            </div>
          )}
        </Panel>

        <Panel title={published ? 'Reviewer concerns' : 'Rejection reasons'}>
          {published ? (
            <p className="mb-3 text-xs text-gray-500">
              This paper is already published, so these are points a reviewer could raise, not reasons it would be rejected.
            </p>
          ) : null}
          {analysis.rejection_reasons.length === 0 ? (
            <p className="text-sm text-gray-500">
              {unverifiedConcerns.length > 0
                ? 'No concern could be tied to a passage of your manuscript. The ones raised are listed below as unverified.'
                : published
                  ? 'No concrete concerns identified'
                  : 'No major rejection risks identified'}
            </p>
          ) : (
            <div className="space-y-2">
              {analysis.rejection_reasons.map((item, index) => (
                <ReasonCard
                  key={`${item.severity}-${index}`}
                  item={item}
                  targetJournal={result.journal.target}
                  field={analysis.field}
                  sectionText={item.section ? analysis.sections[item.section]?.tool_text : null}
                  copy={
                    paperCopy && item.section && copySections.has(item.section)
                      ? { documentId: paperCopy.id, sectionId: copySections.get(item.section) as string }
                      : null
                  }
                />
              ))}
            </div>
          )}
        </Panel>

        {criteriaEntries.length > 0 || notAssessed.length > 0 || groundingNotes.length > 0 ? (
          <Panel title="Score breakdown">
            {criteriaEntries.length > 0 ? (
              <div className="space-y-3">
                {criteriaEntries.map(([key, item]) => (
                  <div key={key}>
                    <div className="flex items-center gap-3">
                      <p className="w-36 shrink-0 text-sm font-medium">{CRITERION_LABEL[key] ?? key.replaceAll('_', ' ')}</p>
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-100">
                        <div
                          className={`h-full ${barClass(item.score)}`}
                          style={{ width: `${Math.min(100, Math.max(0, item.score))}%` }}
                        />
                      </div>
                      <span className="w-8 text-right text-sm text-gray-700">{item.score}</span>
                    </div>
                    {(item.adjustments ?? []).map((note) => (
                      <p key={note} className="mt-1 text-xs text-amber-800 sm:pl-[9.75rem]">
                        {note}
                        {typeof item.raw_score === 'number' ? ` (the model gave ${item.raw_score})` : ''}
                      </p>
                    ))}
                    {typeof item.coverage === 'number' ? (
                      <p className="mt-1 text-xs text-gray-500 sm:pl-[9.75rem]">
                        Coverage {Math.round(item.coverage * 100)}% of references settled
                      </p>
                    ) : null}
                    {item.reason ? (
                      <p className="mt-1 text-xs text-gray-500 sm:pl-[9.75rem]">
                        {item.computed ? 'Computed from the reference check. ' : ''}
                        {item.reason}
                      </p>
                    ) : null}
                  </div>
                ))}
                <p className="text-xs text-gray-400">
                  The overall score is the weighted mean of these criteria, so it stays comparable between papers.
                  Limits applied by code (publication record, inconsistencies in the paper, verified concerns) are
                  shown under each criterion.
                </p>
              </div>
            ) : null}
            {notAssessed.length > 0 ? (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">Not assessed</p>
                <ul className="mt-1 space-y-1">
                  {notAssessed.map((note) => (
                    <li key={note} className="text-xs text-amber-900">{note}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {groundingNotes.length > 0 ? (
              <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-600">Checked against your manuscript</p>
                <ul className="mt-1 space-y-1">
                  {groundingNotes.map((note) => (
                    <li key={note} className="text-xs text-gray-600">{note}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Panel>
        ) : null}

        <Panel title="Novelty assessment">
          {analysis.novelty ? (
            <NoveltyDetail novelty={analysis.novelty} />
          ) : (
            <p className="text-sm leading-6 text-gray-800">{analysis.novelty_assessment}</p>
          )}
        </Panel>

        <Panel title="Citation Autopsy">
          <div className="flex flex-wrap gap-2">
            <Chip className="bg-green-50 text-green-700">{result.citations.verified} verified</Chip>
            <Chip className="bg-red-50 text-red-700">{result.citations.ghost} ghost</Chip>
            <Chip className="bg-gray-100 text-gray-600">
              {result.citations.unverified - (result.citations.check_incomplete ?? 0)} unverified
            </Chip>
            {result.citations.check_incomplete ? (
              <Chip className="bg-amber-50 text-amber-700">{result.citations.check_incomplete} not checked</Chip>
            ) : null}
          </div>
          {result.citations.editorial_warnings?.length ? (
            <ul className="mt-3 space-y-1">
              {result.citations.editorial_warnings.map((warning) => (
                <li key={warning} className="text-xs text-gray-500">⚠ {warning}</li>
              ))}
            </ul>
          ) : null}
          <CitationTable items={result.citations.items} total={result.citations.total} />
        </Panel>

        <Panel title="Journal fit">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium text-gray-900">
              {result.journal.openalex_name ?? result.journal.target}
            </p>
            <Chip
              className={
                !result.journal.found
                  ? 'bg-gray-100 text-gray-600'
                  : result.journal.match_quality === 'approximate'
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-green-50 text-green-700'
              }
            >
              {!result.journal.found ? 'not found' : result.journal.match_quality === 'approximate' ? 'closest match' : 'found'}
            </Chip>
          </div>
          {result.journal.note ? <p className="mt-2 text-sm text-amber-800">{result.journal.note}</p> : null}
          {result.journal.found ? (
            <div className="mt-3">
              {typeof result.journal.works_count === 'number' ? (
                <p className="text-sm text-gray-600">
                  {result.journal.works_count.toLocaleString()} works indexed
                </p>
              ) : null}
              {result.journal.recent_papers.length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {result.journal.recent_papers.slice(0, 3).map((paper) => (
                    <li key={`${paper.year}-${paper.title}`} className="text-sm text-gray-700">
                      {paper.title}
                      {paper.year != null ? <span className="text-gray-400"> ({paper.year})</span> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {analysis.journal_policy?.basis ? (
            <p className="mt-3 rounded-md bg-stone-50 px-3 py-2 text-xs text-stone-700">
              <span className="font-semibold">
                {analysis.journal_policy.tier === 'soundness'
                  ? 'Soundness-only journal. '
                  : analysis.journal_policy.tier === 'selective'
                    ? 'Selective journal. '
                    : ''}
              </span>
              {analysis.journal_policy.basis}
            </p>
          ) : null}
          {(analysis.venue_statements ?? []).length > 0 ? (
            <p className="mt-2 text-xs text-amber-800">
              The file states: {(analysis.venue_statements ?? []).map((v) => `“${v}”`).join(' · ')}
            </p>
          ) : null}
          <p className="mt-3 text-sm leading-6 text-gray-800">{analysis.journal_fit}</p>
          <LetterBasis points={(analysis.letter_points ?? []).filter((p) => p.kind === 'journal_fit')} />
        </Panel>

        {consistencyReport && consistencyReport.status !== 'not_applicable' ? (
          <Panel title="Consistency check">
            <ConsistencyPanel report={consistencyReport} />
          </Panel>
        ) : null}

        {disclosures && (disclosures.competing_interests || disclosures.funding) ? (
          <Panel title="Disclosures">
            <DisclosuresPanel disclosures={disclosures} />
          </Panel>
        ) : null}

        {unverifiedConcerns.length > 0 ? (
          <Panel title="Unverified concerns">
            <p className="mb-3 text-xs text-gray-500">
              Raised by the model but not tied to any passage of your manuscript. They are not counted as rejection
              reasons and do not affect the score. Check each one against your paper before acting on it.
            </p>
            <ul className="space-y-2">
              {unverifiedConcerns.map((item, index) => (
                <li key={`unverified-${index}`} className="rounded-lg border border-dashed border-gray-300 bg-white p-3">
                  <p className="text-sm text-gray-800">{item.problem || item.reason}</p>
                  {item.unverified_reason ? (
                    <p className="mt-1 text-xs text-amber-800">{item.unverified_reason}</p>
                  ) : null}
                  {item.solution || item.fix ? (
                    <p className="mt-1 text-xs text-gray-500">Suggested: {item.solution || item.fix}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}

        {paperCopy || result.document_note ? (
          <Panel title="Your editable paper">
            {paperCopy ? <PaperCopyPanel copy={paperCopy} /> : <p className="text-sm text-amber-800">{result.document_note}</p>}
          </Panel>
        ) : null}
      </div>

      <section className="card mt-5 flex flex-wrap items-center justify-between gap-4 p-5 print:hidden">
        <div>
          <h2 className="text-[15px] font-bold">Fix your draft</h2>
          <p className="mt-0.5 text-[13px] text-gray-600">Open a writing tool, set for {result.journal.target}.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => openTool('/calibrate')} className="btn btn-plum">
            Voice Calibrator
          </button>
          <button type="button" onClick={() => openTool('/forge')} className="btn btn-outline">
            Abstract Forge
          </button>
          <button type="button" onClick={() => openTool('/heatmap')} className="btn btn-outline">
            Writing Signals Heatmap
          </button>
        </div>
      </section>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-gray-500">{result.meta.word_count.toLocaleString()} words read</p>
        <button
          type="button"
          onClick={() => {
            reset()
            navigate('/app')
          }}
          className="btn btn-outline print:hidden"
        >
          Analyse another paper
        </button>
      </div>
    </div>
  )
}

function ScoreRing({ score }: { score: number }): ReactElement {
  const radius = 34
  const circumference = 2 * Math.PI * radius
  const clamped = Math.min(100, Math.max(0, score))
  const offset = circumference * (1 - clamped / 100)

  return (
    <div className="relative mx-auto h-24 w-24">
      <svg viewBox="0 0 80 80" className="h-24 w-24 -rotate-90" aria-hidden="true">
        <circle cx="40" cy="40" r={radius} fill="none" stroke="#eae5f2" strokeWidth="6" />
        <circle
          cx="40"
          cy="40"
          r={radius}
          fill="none"
          stroke={ringStroke(clamped)}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <b className="font-mono text-[28px] font-extrabold leading-none">{score}</b>
        <span className="mt-1 font-mono text-[10px] tracking-wider text-gray-500">/ 100</span>
      </div>
    </div>
  )
}

/** "Citation Autopsy" -> "panel-citation-autopsy", so the shortcut bar can jump to a panel. */
function panelId(title: string): string {
  return `panel-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
}

function Panel({ title, children }: { title: string; children: ReactNode }): ReactElement {
  const [open, setOpen] = useState(true)
  const id = panelId(title)

  useEffect(() => {
    const openIfAsked = (event: Event): void => {
      if ((event as CustomEvent<string>).detail === id) setOpen(true)
    }
    window.addEventListener(OPEN_PANEL_EVENT, openIfAsked)
    return () => window.removeEventListener(OPEN_PANEL_EVENT, openIfAsked)
  }, [id])

  return (
    <section id={id} className="card mb-4 scroll-mt-32 last:mb-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left"
      >
        <span className="text-[15px] font-bold">{title}</span>
        <span className={`text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true">
          ▾
        </span>
      </button>
      <div className={`grid grid-cols-[minmax(0,1fr)] transition-[grid-template-rows] duration-300 ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
        <div className="min-w-0 overflow-hidden">
          <div
            className="panel-scroll max-h-[70vh] overflow-y-auto border-t border-gray-100 px-5 py-4 print:max-h-none print:overflow-visible"
            tabIndex={open ? 0 : -1}
            role="region"
            aria-label={title}
          >
            {children}
          </div>
        </div>
      </div>
    </section>
  )
}

function PaperCopyPanel({ copy }: { copy: DocumentInfo }): ReactElement {
  const setDocument = useRejectaStore((state) => state.setDocument)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setMessage(null)
    try {
      await action()
    } catch (err: unknown) {
      setMessage(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  const base = copy.filename.replace(/\.[^.]+$/, '') || 'manuscript'
  return (
    <div className="text-sm text-gray-700">
      <p>
        Version {copy.version} of <span className="font-medium">{copy.filename}</span> · kept until{' '}
        {new Date(copy.expires_at).toLocaleString()}
      </p>
      <p className="mt-1 text-xs text-gray-500">
        Use Calibrate on a section below, then “Update in paper” to write the result into this copy.
      </p>
      {copy.notes.map((note) => (
        <p key={note} className="mt-1 text-xs text-gray-500">{note}</p>
      ))}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => downloadDocument(copy.id, `${base}-rejecta-v${copy.version}.docx`))}
          className="rounded bg-primary-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
        >
          Download paper (.docx)
        </button>
        <button
          type="button"
          disabled={busy || !copy.can_undo}
          onClick={() => run(async () => setDocument(await undoDocument(copy.id)))}
          className="rounded border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-800 disabled:opacity-40"
        >
          Undo last change
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await deleteDocument(copy.id)
              setDocument(null)
            })
          }
          className="rounded border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 disabled:opacity-50"
        >
          Delete copy now
        </button>
      </div>
      {message ? <p className="mt-2 text-xs text-red-700">{message}</p> : null}
    </div>
  )
}

function Chip({ className, children }: { className: string; children: ReactNode }): ReactElement {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>{children}</span>
}

function CitationTable({
  items,
  total,
}: {
  items: CitationResult[]
  total: number
}): ReactElement {
  const [showAll, setShowAll] = useState(false)
  const visible = showAll ? items : items.slice(0, VISIBLE_CITATIONS)

  if (items.length === 0) {
    return <p className="mt-3 text-sm text-gray-500">No references extracted</p>
  }

  return (
    <div className="mt-3">
      <ul className="divide-y divide-gray-100">
        {visible.map((item, index) => (
          <li key={`${item.status}-${index}`} className="flex items-start gap-3 py-2">
            <span
              className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium uppercase ${
                item.check_incomplete ? 'bg-amber-50 text-amber-700' : STATUS_BADGE[item.status]
              }`}
            >
              {item.check_incomplete ? 'not checked' : item.status}
            </span>
            <span className="text-sm text-gray-700">
              {item.title ? (
                <>
                  <span className="font-medium text-gray-900">{item.title}</span>
                  <span className="mt-0.5 block text-xs text-gray-500">{citationMeta(item)}</span>
                  {item.source_url ? (
                    <a
                      href={item.source_url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-0.5 block text-xs text-sky-700 underline"
                    >
                      View source
                    </a>
                  ) : null}
                </>
              ) : (
                <>
                  {truncate(item.raw, 140)}
                  {item.status !== 'verified' && item.diagnostic_reason ? (
                    <span className="mt-0.5 block text-xs text-gray-500">{item.diagnostic_reason}</span>
                  ) : null}
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      {items.length > VISIBLE_CITATIONS ? (
        <button
          type="button"
          onClick={() => setShowAll((value) => !value)}
          className="mt-2 text-sm text-gray-700 underline"
        >
          {showAll ? 'Show fewer' : `Show all ${total}`}
        </button>
      ) : null}
    </div>
  )
}

/** A section's fix plan: numbered steps, most important first, each with the words it is about and what to do. */
function FixPlan({ plan }: { plan: FixStep[] }): ReactElement {
  return (
    <ol className="mt-2 w-full space-y-2">
      {plan.map((item) => (
        <li
          key={item.step}
          className={`rounded-md border-l-2 px-3 py-2 text-sm ${item.severity === 'major' ? 'border-red-400 bg-red-50/50' : 'border-amber-300 bg-amber-50/40'}`}
        >
          <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            Step {item.step} · {item.severity}
            {item.source === 'checklist' ? ' · found by code' : ''}
          </p>
          <p className="text-gray-800">{item.problem}</p>
          {item.impact ? <p className="mt-0.5 text-xs text-gray-600">Why it matters: {item.impact}</p> : null}
          {item.quote ? (
            <blockquote className="mt-1 border-l-2 border-gray-200 pl-2 text-xs italic text-gray-500">“{item.quote}”</blockquote>
          ) : null}
          <p className="mt-1 text-sky-700">→ {item.action}</p>
          {item.rule ? <p className="mt-0.5 text-[10px] text-gray-400">Check: {item.rule}</p> : null}
        </li>
      ))}
    </ol>
  )
}

/** The section review: what the section does, what is good, and the problems, each with the words it is about. */
function SectionReviewBlock({ section }: { section: SectionScore }): ReactElement {
  const strengths = section.strengths ?? []
  const findings = section.findings ?? []
  const basis = section.score_basis ?? []
  const [showBasis, setShowBasis] = useState(false)
  return (
    <div className="mt-2 space-y-2 sm:pl-[7.5rem]">
      {section.summary ? <p className="text-sm text-gray-700">{section.summary}</p> : null}
      {basis.length > 0 ? (
        <div className="text-xs">
          <button
            type="button"
            onClick={() => setShowBasis((value) => !value)}
            aria-expanded={showBasis}
            className="text-stone-500 underline hover:text-stone-800"
          >
            {showBasis ? 'Hide how this score was set ▴' : 'How this score was set ▾'}
          </button>
          {showBasis ? (
            <ul className="mt-1 space-y-0.5 text-gray-500">
              {basis.map((step, index) => (
                <li key={index}>{step}</li>
              ))}
              <li className="pt-0.5 text-gray-400">
                Computed from the findings and checklist below, so the same findings always give the same score.
              </li>
            </ul>
          ) : null}
        </div>
      ) : null}
      {strengths.map((item, index) => (
        <div key={`s-${index}`} className="text-sm">
          <p className="text-green-700">✓ {item.point}</p>
          {item.quote ? (
            <blockquote className="ml-4 mt-0.5 border-l-2 border-green-100 pl-2 text-xs italic text-gray-500">“{item.quote}”</blockquote>
          ) : null}
        </div>
      ))}
      {findings.map((item, index) => (
        <div
          key={`f-${index}`}
          className={`rounded-md border-l-2 px-3 py-2 text-sm ${item.severity === 'major' ? 'border-red-400 bg-red-50/50' : 'border-amber-300 bg-amber-50/40'}`}
        >
          <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            {item.severity}
            {item.status === 'not_reported' ? ' · not reported in the paper' : ''}
            {item.claim_id ? ` · about claim ${item.claim_id}` : ''}
          </p>
          {item.claim ? <p className="text-xs text-gray-500">Claim: “{item.claim}”</p> : null}
          <p className="text-gray-800">{item.problem}</p>
          {item.impact ? <p className="mt-0.5 text-xs text-gray-600">Why it matters: {item.impact}</p> : null}
          {item.quote ? (
            <blockquote className="mt-1 border-l-2 border-gray-200 pl-2 text-xs italic text-gray-500">
              “{item.quote}”
              {item.evidence_ids?.length ? <span className="not-italic text-gray-400"> [{item.evidence_ids.join(', ')}]</span> : null}
            </blockquote>
          ) : null}
          <p className="mt-1 text-sky-700">→ {item.fix}</p>
          {item.addressed ? (
            <p className="mt-1 text-xs text-gray-600">
              What the paper does: <span className="italic">“{item.addressed}”</span>
            </p>
          ) : null}
          {item.searched ? (
            <p className="mt-0.5 text-[10px] text-gray-500">Searched every section of the paper, appendices included: not found.</p>
          ) : null}
          {item.cross_reference ? (
            <p className="mt-0.5 text-[10px] text-amber-700">A gap of this section only: the paper covers it in another section.</p>
          ) : null}
          <p className="mt-0.5 text-[10px] text-gray-400">
            {item.evidence_ids?.length || item.quote ? (
              <span className="text-green-700">✓ Verified against the text{item.page ? `, p. ${item.page}` : ''}</span>
            ) : (
              <span>Not reported anywhere in the paper (searched)</span>
            )}
            {item.source && item.origin === 'rubric' ? ` · Check: ${item.source}` : ''}
          </p>
        </div>
      ))}
    </div>
  )
}

/** The paper's outline as code read it from the file: what is main text, what is appendix, and on which page;
 * and what the main text lacks. The review names only these sections. */
function StructurePanel({ outline, notes }: { outline: AnalysisResult['outline']; notes: string[] }): ReactElement | null {
  const entries = outline ?? []
  if (entries.length === 0 && notes.length === 0) return null
  return (
    <div className="mb-3 rounded-lg border border-stone-200 p-3 text-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Paper structure (read from the file)</p>
      <ul className="mt-1 flex flex-wrap gap-1.5">
        {entries.map((e) => (
          <li
            key={e.key}
            className={`rounded px-2 py-0.5 text-xs ${e.part === 'appendix' ? 'bg-amber-50 text-amber-800' : 'bg-stone-100 text-stone-700'}`}
          >
            {e.display}
            {e.children?.length ? (
              <span className="text-stone-400"> · {e.children.map((c) => `${c.label} ${c.title}`).join(' · ')}</span>
            ) : null}
          </li>
        ))}
      </ul>
      {notes.map((note, index) => (
        <p key={index} className="mt-1.5 text-xs text-stone-600">
          ⓘ {note}
        </p>
      ))}
    </div>
  )
}

const AUDIT_VERDICT: Record<string, { label: string; tone: string }> = {
  present: { label: 'removed: the paper has it', tone: 'text-green-700' },
  partly: { label: 'corrected: the paper does part of it', tone: 'text-amber-700' },
  absent: { label: 'kept: not found anywhere in the paper', tone: 'text-red-700' },
}

/** Every "the paper lacks X" statement of the report, checked against the whole paper: what was removed,
 * what was corrected, and what was confirmed missing, with the paper's own words for each. */
const NOVELTY_TONE: Record<string, string> = {
  new: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  incremental: 'bg-amber-50 text-amber-800 ring-amber-200',
  overlapping: 'bg-rose-50 text-rose-800 ring-rose-200',
}

const RELATION_LABEL: Record<string, string> = {
  same_finding: 'Already reported',
  builds_on: 'Builds on',
  challenges: 'Challenges',
  reuses_data_from: 'Reuses data from',
}

const KIND_LABEL: Record<string, string> = {
  new_experiment: 'New experiment',
  reanalysis_of_existing_results: 'Reanalysis of results already shown',
  new_explanation: 'New explanation',
  new_scope: 'New scope',
}

function Ids({ ids }: { ids: string[] }): ReactElement | null {
  if (!ids.length) return null
  return <span className="ml-1 font-mono text-[11px] text-gray-500">[{ids.slice(0, 4).join(', ')}]</span>
}

function placeText(place: NoveltyPlace): string {
  if (place.appendix) return `${place.label}, ${place.appendix}${place.page ? `, p. ${place.page}` : ''}`
  const bits = [place.label, place.page ? `p. ${place.page}` : '', place.cited_in ? `cited in ${place.cited_in}` : '']
  return bits.filter(Boolean).join(', ')
}

function Row({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] gap-2 max-sm:grid-cols-1 max-sm:gap-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function InterventionText({ i }: { i: NoveltyIntervention }): ReactElement {
  if (i.kind === 'same_as') {
    return (
      <span>
        Same intervention as {i.claim} (both rest on {i.figure}): <span className="text-amber-700">{i.note}</span>
      </span>
    )
  }
  if (i.kind === 'inputs') {
    return (
      <span>
        Applied to the models&apos; own inputs ({i.representation.text || i.family || 'as defined'}), so not itself a confound.
        <Ids ids={i.representation.ids} />{' '}
        {i.side_effects.ids.length ? (
          <>
            It also changes {i.side_effects.text}.
            <Ids ids={i.side_effects.ids} />
          </>
        ) : (
          <span className="text-gray-600">Whether it changes sparsity, scale, type or dimensionality is not stated.</span>
        )}
      </span>
    )
  }
  return (
    <span className="text-amber-700">
      Defined with {i.representation.text}, computed from {i.family}
      {i.terms.length ? ` (${i.terms.join(', ')})` : ''}
      <Ids ids={i.representation.ids} />; {i.models.names.join(', ')} take {i.family} as input
      <Ids ids={i.models.ids} /> —{' '}
      {i.same ? `the same representation (${i.shared.join(', ').toUpperCase()})` : `a related representation of the same family, not the same one`}.
      Not causal without ruling this out.
    </span>
  )
}

function StrengthRows({ c }: { c: NoveltyContribution }): ReactElement {
  const s = c.strength
  return (
    <>
      <Row label="Counts">
        {s.counts.length ? (
          s.counts.map((x) => (
            <span key={`${x.n}-${x.source}`} className="block">
              {x.n} {x.what}
              {x.from_caption ? (
                <span className="text-gray-600">
                  {' '}
                  (from the caption of {x.source}
                  {x.names?.length ? `: ${x.names.join(', ')}` : ''})
                </span>
              ) : x.source ? (
                <span className="text-gray-600"> ({x.source})</span>
              ) : null}
              <Ids ids={x.ids} />
            </span>
          ))
        ) : (
          <span className="text-gray-600">Not given in the text or captions.</span>
        )}
      </Row>
      <Row label="Control">
        {s.control.ids.length ? (
          <>
            {s.control.text}
            <Ids ids={s.control.ids} />
          </>
        ) : (
          <span className="text-amber-700">No control, ablation or counter-test.</span>
        )}
      </Row>
      <Row label="Repeats">
        {s.repeats.ids.length ? (
          <>
            {s.repeats.text}
            <span className="text-gray-600">
              {s.repeats.covers.length ? ` — covers ${s.repeats.covers.join(', ')}` : ' — which experiments it covers is not stated'}
            </span>
            <Ids ids={s.repeats.ids} />
          </>
        ) : (
          <span className="text-amber-700">Not stated.</span>
        )}
      </Row>
      {(s.repeats.subsets ?? []).length > 1 ? (
        <Row label="By subset">
          {(s.repeats.subsets ?? []).map((x, n) => (
            <span key={n} className="block">
              {x.count || 'a different count, not stated'}
              {x.kind === 'tuning' ? ' (tuning budget)' : ''}
              <span className="text-gray-600"> — {x.applies_to}</span>
              <Ids ids={x.ids} />
            </span>
          ))}
        </Row>
      ) : null}
      {(s.repeats.applies ?? []).map((a) => (
        <Row key={a.label} label={`Repeats, ${a.label}`}>
          {a.text}
        </Row>
      ))}
      {s.error_bars.map((e) => (
        <Row key={e.label} label={`Error bars, ${e.label}`}>
          {e.caption_defines ? (
            <>Defined in the caption: “{e.definition}”</>
          ) : (
            <span className="text-gray-600">Not defined in the caption; whether they are drawn cannot be read from the text.</span>
          )}
        </Row>
      ))}
      <Row label="Spread values">
        {s.spread.status === 'shown' ? (
          <>
            {s.spread.text}
            <Ids ids={s.spread.ids} />
          </>
        ) : s.spread.status === 'referred_not_shown' ? (
          <span className="text-amber-700">
            Referred to{s.spread.text ? ` in ${s.spread.text}` : ''}, not shown: the appendix it points to does not show them.
            <Ids ids={s.spread.ids} />
          </span>
        ) : (
          <span className="text-amber-700">Not shown.</span>
        )}
      </Row>
    </>
  )
}

/** A numbered citation ("4–8") reads as a stray number without "Ref.". */
function citationName(citation: string): string {
  return /^[\d\s,\u2013-]+$/.test(citation) ? `Ref. ${citation}` : citation
}

function priorGroups(prior: NoveltyContribution['prior']): [string, NoveltyContribution['prior']][] {
  const groups = new Map<string, NoveltyContribution['prior']>()
  for (const item of prior) {
    const label = item.by_scope ? 'Within scope of' : RELATION_LABEL[item.relation] ?? item.relation
    groups.set(label, [...(groups.get(label) ?? []), item])
  }
  return [...groups]
}

function NoveltyClaim({ c }: { c: NoveltyContribution }): ReactElement {
  return (
    <li className="rounded-lg border border-gray-200 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs text-gray-500">{c.claim}</span>
        {c.main ? <span className="text-[11px] uppercase tracking-wide text-gray-500">main</span> : null}
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${NOVELTY_TONE[c.status] ?? ''}`}>
          {c.status_label || c.status}
        </span>
        {c.contribution_type ? (
          <span className="text-[11px] text-gray-500">{c.contribution_type.replace(/_/g, ' ')}</span>
        ) : null}
      </div>
      <p className="mt-1 font-medium text-gray-900">{c.statement}</p>
      <dl className="mt-2 space-y-1.5">
        {c.scope.text ? (
          <Row label="Scope">
            {c.scope.text}
            <Ids ids={c.scope.ids} />
          </Row>
        ) : null}
        {priorGroups(c.prior).map(([label, items]) => (
          <Row key={label} label={label}>
            {items.map((p, index) => (
              <span key={index} className={p.by_scope ? 'block' : 'mr-3 inline-block'}>
                {p.citations.map(citationName).join('; ')}
                {p.by_scope ? <span className="text-gray-600"> — earlier work on {p.covers}, which this claim falls under</span> : null}
                <Ids ids={p.ids} />
              </span>
            ))}
          </Row>
        ))}
        {c.theory ? (
          <Row label="Known theory">
            Rests on {c.theory.citations.join('; ')}: the novelty is the application or test, not the theory.
            <Ids ids={c.theory.ids} />
          </Row>
        ) : null}
        <Row label="What is new">
          {c.delta.text ? (
            <>
              {c.delta.text}
              <span className="text-gray-600">
                {' '}
                ({KIND_LABEL[c.evidence_kind] ?? c.evidence_kind}, {c.support})
              </span>
              <Ids ids={c.delta.ids} />
            </>
          ) : (
            <span className="text-gray-600">Nothing specific is shown as new.</span>
          )}
        </Row>
        {c.places.length ? (
          <Row label="Evidence">
            {c.places.map((p) => (
              <span key={p.label} className="block">
                {placeText(p)}
              </span>
            ))}
          </Row>
        ) : null}
        {c.intervention ? (
          <Row label={c.intervention.kind === 'inputs' ? 'Intervention' : 'Possible confound'}>
            <InterventionText i={c.intervention} />
          </Row>
        ) : null}
        <StrengthRows c={c} />
        {c.limits.ids.length ? (
          <Row label="Limits">
            {c.limits.text}
            <Ids ids={c.limits.ids} />
          </Row>
        ) : null}
        {c.skeptic.ids.length ? (
          <Row label="Skeptic's objection">
            {c.skeptic.text}
            <Ids ids={c.skeptic.ids} />
          </Row>
        ) : null}
        {c.strengthen.ids.length ? (
          <Row label="Would be stronger with">
            {c.strengthen.text}
            <Ids ids={c.strengthen.ids} />
          </Row>
        ) : null}
        {(c.checks ?? [])
          .filter((d) => d.check === 'task_metric_mix')
          .map((d) => (
            <Row key={d.text} label="Design check">
              <span className="text-amber-700">{d.text}</span>
            </Row>
          ))}
        {c.notes.map((n) => (
          <Row key={n} label="Note">
            <span className="text-gray-600">{n}</span>
          </Row>
        ))}
      </dl>
    </li>
  )
}

function NoveltyDetail({ novelty }: { novelty: Novelty }): ReactElement {
  const reasonIds = novelty.reason_ids.length
    ? novelty.reason_ids
    : novelty.contributions.filter((c) => c.main).flatMap((c) => [...c.prior.flatMap((p) => p.ids), ...c.delta.ids])
  return (
    <div className="space-y-4 text-sm leading-6 text-gray-800">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${NOVELTY_TONE[novelty.verdict] ?? ''}`}>
          {novelty.verdict_label || novelty.verdict}
        </span>
        {novelty.reason ? (
          <span>
            {novelty.reason}
            <Ids ids={[...new Set(reasonIds)]} />
          </span>
        ) : null}
      </div>
      {novelty.journal ? (
        <p className="text-gray-700">
          <span className="text-xs font-medium uppercase tracking-wide text-gray-500">Against the journal ({novelty.journal.tier}): </span>
          {novelty.journal.text}.
        </p>
      ) : null}
      {novelty.overall.length ? (
        <p>
          {novelty.overall.map((s) => (
            <span key={s.text}>
              {s.text}
              <Ids ids={s.ids} />{' '}
            </span>
          ))}
        </p>
      ) : null}
      {novelty.design_checks?.length ? (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Design checks</p>
          <ul className="mt-1 space-y-1">
            {novelty.design_checks.map((d) => (
              <li key={d.text}>
                {d.text}
                <Ids ids={d.ids} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <ul className="space-y-3">
        {novelty.contributions.map((c) => (
          <NoveltyClaim key={c.claim} c={c} />
        ))}
      </ul>
      {novelty.superlatives.length ? (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Self-described superlatives</p>
          <ul className="mt-1 space-y-1">
            {novelty.superlatives.map((s) => (
              <li key={s.ids.join()}>
                <span className={s.supported ? 'text-emerald-700' : 'text-amber-700'}>
                  {s.supported ? 'Backed by a comparison' : 'Unverified'}
                </span>
                {': '}“{s.text}”
                {s.supported ? (
                  <span className="text-gray-600">
                    {' '}— backed on {s.axes_backed.join(', ')}
                    {s.axes_not_covered.length ? `; not on ${s.axes_not_covered.join(', ')}` : ''}
                  </span>
                ) : null}
                <Ids ids={[...s.ids, ...s.evidence_ids]} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="text-xs text-gray-500">
        Judged against the earlier work this paper itself cites; work it does not cite was not searched.
      </p>
    </div>
  )
}

function AbsenceAuditPanel({ audit }: { audit: AbsenceAudit }): ReactElement | null {
  const [open, setOpen] = useState(false)
  if (!audit.checked) return null
  return (
    <div className="mb-4 rounded-lg border border-stone-200 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-stone-800">
          <span className="font-semibold">“Missing” statements checked against the {audit.mode}.</span> {audit.checked} checked:{' '}
          {audit.present} removed, {audit.partly} corrected, {audit.absent} confirmed missing.
        </p>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="text-xs text-stone-500 underline hover:text-stone-800"
        >
          {open ? 'Hide ▴' : 'Show each ▾'}
        </button>
      </div>
      {open ? (
        <ul className="mt-2 space-y-2 text-xs">
          {audit.items.map((item, index) => (
            <li key={index} className="rounded-md border border-stone-100 p-2">
              <p className="text-stone-500">
                {item.where}
                {item.scope ? ` · judged on ${item.scope}` : ''} ·{' '}
                <span className={AUDIT_VERDICT[item.verdict]?.tone}>{AUDIT_VERDICT[item.verdict]?.label}</span>
              </p>
              <p className={item.verdict === 'absent' ? 'text-stone-800' : 'text-stone-500 line-through decoration-stone-300'}>
                {item.statement}
              </p>
              {item.parts?.length ? (
                <p className="mt-0.5 text-stone-600">
                  {item.parts.map((part, n) => (
                    <span
                      key={n}
                      className={`mr-2 ${part.found ? (part.in_scope === false ? 'text-amber-700' : 'text-green-700') : part.pointer ? 'text-amber-700' : 'text-red-700'}`}
                    >
                      {part.found ? (part.in_scope === false ? '↗' : '✓') : part.pointer ? '⇢' : '✗'} {part.part}
                      {part.found && part.where ? ` (${part.in_scope === false ? 'only in ' : ''}${part.where})` : ''}
                      {!part.found && part.pointer ? ' (only referred to, not shown in the file)' : ''}
                    </span>
                  ))}
                </p>
              ) : null}
              {item.corrected ? <p className="mt-0.5 text-stone-800">→ {item.corrected}</p> : null}
              {item.evidence ? (
                <blockquote className="mt-1 border-l-2 border-stone-200 pl-2 italic text-stone-500">
                  “{item.evidence}” <span className="not-italic text-stone-400">[{item.evidence_ids.join(', ')}]</span>
                </blockquote>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

const FACT_PREFIX: Record<string, string> = {
  F: 'Concern',
  S: 'Strength',
  C: 'Claim',
  O: 'Structure',
  V: 'Publication context',
  J: 'Journal',
}

/** What each sentence of the letter rests on: the verified facts it cites. */
function LetterBasis({ points }: { points: LetterPoint[] }): ReactElement | null {
  const [open, setOpen] = useState(false)
  if (points.length === 0) return null
  const describe = (fact: Record<string, unknown>): string => {
    const text = fact.problem ?? fact.point ?? fact.statement ?? fact.text ?? (Array.isArray(fact.papers) ? (fact.papers as string[]).join('; ') : '')
    const where = typeof fact.where === 'string' && fact.where ? ` (${fact.where})` : ''
    return `${String(text)}${where}`
  }
  return (
    <div className="mt-2 text-xs">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="text-stone-500 underline hover:text-stone-800"
      >
        {open ? 'Hide what this is based on ▴' : 'What each sentence is based on ▾'}
      </button>
      {open ? (
        <ol className="mt-2 space-y-2">
          {points.map((point, index) => (
            <li key={index} className="rounded-md border border-stone-200 p-2">
              <p className="text-stone-800">{point.text}</p>
              <ul className="mt-1 space-y-0.5 text-stone-500">
                {point.refs.map((ref) => (
                  <li key={ref}>
                    <span className="font-mono text-stone-400">{ref}</span> {FACT_PREFIX[ref[0]] ?? ''}:{' '}
                    {point.facts[ref] ? describe(point.facts[ref]) : ''}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  )
}

const ANSWER_LABEL: Record<string, { label: string; tone: string }> = {
  supported: { label: 'answered by the paper', tone: 'text-green-700' },
  problem: { label: 'problem', tone: 'text-red-700' },
  not_reported: { label: 'not reported', tone: 'text-amber-700' },
  cant_tell: { label: 'could not tell', tone: 'text-gray-500' },
}

const REMOVED_LABEL: Record<string, string> = {
  without_evidence: 'cited no sentence of the paper',
  found_in_paper: 'the paper reports it after all',
  answered_by_paper: 'the paper answers it',
  not_specific: 'not specific to this paper',
  narrowed: 'narrowed to what the paper does not answer',
}

/** What the section review checked: the paper's claims, the rubric packs used, every question and its answer,
 * and every finding that was removed (and why), so a reader can check the review itself. */
function LedgerPanel({ ledger }: { ledger: EvidenceLedgerSummary }): ReactElement {
  const [open, setOpen] = useState(false)
  const removedTotal = Object.values(ledger.removed ?? {}).reduce((a, b) => a + b, 0)
  const checks = ledger.checks ?? []
  return (
    <div className="mb-4 rounded-lg border border-stone-200 bg-stone-50 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-stone-800">
          <span className="font-semibold">Checked against the paper's own claims.</span>{' '}
          {ledger.claims.length} claim(s), {ledger.questions} check(s) from{' '}
          {ledger.packs.map((p) => p.title).join(', ') || 'the general rubric'}.
          {removedTotal > 0 ? ` ${removedTotal} draft finding(s) removed after checking.` : ''}
        </p>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="text-xs text-stone-500 underline hover:text-stone-800"
        >
          {open ? 'Hide details ▴' : 'Show claims and checks ▾'}
        </button>
      </div>
      {open ? (
        <div className="mt-3 space-y-3">
          <ul className="space-y-1.5">
            {ledger.claims.map((claim) => (
              <li key={claim.id}>
                <p className="text-stone-800">
                  <span className="font-mono text-xs text-stone-500">{claim.id}</span>{' '}
                  {claim.main ? <span className="text-[10px] font-semibold uppercase text-stone-500">main · </span> : null}
                  <span className="text-[10px] uppercase text-stone-400">{claim.type}</span> {claim.statement}
                  {claim.findings > 0 ? (
                    <span className="ml-1 text-xs text-red-700">({claim.findings} finding{claim.findings > 1 ? 's' : ''})</span>
                  ) : (
                    <span className="ml-1 text-xs text-green-700">(no problem found)</span>
                  )}
                </p>
                {claim.quote ? (
                  <blockquote className="ml-6 border-l-2 border-stone-200 pl-2 text-xs italic text-stone-500">“{claim.quote}”</blockquote>
                ) : null}
              </li>
            ))}
          </ul>
          {checks.length > 0 ? (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Every check and its answer</p>
              <ul className="mt-1 space-y-1 text-xs">
                {checks.map((check) => (
                  <li key={check.q} className="text-stone-700">
                    <span className={ANSWER_LABEL[check.status]?.tone ?? 'text-gray-500'}>
                      {ANSWER_LABEL[check.status]?.label ?? check.status}
                    </span>{' '}
                    · {check.question}
                    {check.evidence_ids.length ? <span className="text-stone-400"> [{check.evidence_ids.join(', ')}]</span> : null}
                    <span className="text-stone-400"> — {check.source}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {(ledger.removed_findings ?? []).length > 0 ? (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Removed after checking</p>
              <ul className="mt-1 space-y-1 text-xs text-stone-600">
                {(ledger.removed_findings ?? []).map((item, index) => (
                  <li key={index}>
                    <span className="line-through decoration-stone-300">{item.problem}</span>{' '}
                    <span className="text-stone-500">— {item.reason}{item.detail ? `: ${item.detail}` : ''}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : removedTotal > 0 ? (
            <p className="text-xs text-stone-500">
              Removed:{' '}
              {Object.entries(ledger.removed)
                .filter(([, n]) => n > 0)
                .map(([key, n]) => `${n} ${REMOVED_LABEL[key] ?? key}`)
                .join('; ')}
            </p>
          ) : null}
          <p className="text-[10px] text-stone-400">
            Search: {ledger.retrieval}. Field: {ledger.field}; kind: {ledger.paper_kind}. Version {ledger.version}.
          </p>
        </div>
      ) : null}
    </div>
  )
}

const CHECK_MARK: Record<SectionCheck['status'], { mark: string; tone: string }> = {
  met: { mark: '✓', tone: 'text-green-700' },
  missing: { mark: '✗', tone: 'text-red-700' },
  issue: { mark: '!', tone: 'text-amber-700' },
  info: { mark: 'i', tone: 'text-gray-500' },
}

/** The section's checklist, decided by code from the text: problems first, then what the paper does, then facts. */
function SectionChecklist({ checks }: { checks: SectionCheck[] }): ReactElement {
  const rank = (c: SectionCheck): number =>
    c.status === 'met' ? 3 : c.status === 'info' ? 4 : c.severity === 'major' ? 0 : c.status === 'missing' ? 1 : 2
  const ordered = [...checks].sort((a, b) => rank(a) - rank(b))
  const problems = checks.filter((c) => c.status === 'missing' || c.status === 'issue').length
  const [open, setOpen] = useState<number | null>(null)
  return (
    <div className="mt-2 sm:pl-[7.5rem]">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">
        Checklist · {problems === 0 ? 'no problems found' : `${problems} to check`}
        <span className="font-normal normal-case tracking-normal"> · read by code from your text</span>
      </p>
      <ul className="mt-1 space-y-1">
        {ordered.map((check, index) => {
          const { mark, tone } = CHECK_MARK[check.status]
          const expandable = Boolean(check.quote || check.detail || check.fix)
          return (
            <li key={`${check.key}-${index}`} className="text-sm">
              <button
                type="button"
                disabled={!expandable}
                onClick={() => setOpen(open === index ? null : index)}
                aria-expanded={open === index}
                className="flex w-full items-start gap-2 text-left disabled:cursor-default"
              >
                <span className={`w-3 shrink-0 text-center font-semibold ${tone}`} aria-hidden="true">{mark}</span>
                <span className="flex-1 text-gray-700">
                  {check.label}
                  {check.severity === 'major' ? (
                    <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-red-700">major</span>
                  ) : null}
                </span>
                {expandable ? <span className="text-xs text-gray-400">{open === index ? '▴' : '▾'}</span> : null}
              </button>
              {open === index ? (
                <div className="ml-5 mt-1 space-y-1 text-xs">
                  {check.detail ? <p className="text-gray-600">{check.detail}</p> : null}
                  {check.quote ? (
                    <blockquote className="border-l-2 border-gray-200 pl-2 italic text-gray-500">“{check.quote}”</blockquote>
                  ) : null}
                  {check.fix ? <p className="text-sky-700">→ {check.fix}</p> : null}
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function SectionRow({
  name,
  section,
  readerMode,
  targetJournal,
  field,
  copy,
}: {
  name: string
  section: SectionScore
  readerMode: boolean
  targetJournal: string
  field?: string | null
  /** The matching section of the working copy, so Calibrate can write the result back into the paper. */
  copy?: { documentId: string; sectionId: string } | null
}): ReactElement {
  const navigate = useNavigate()
  const width = Math.min(100, Math.max(0, section.score))
  const [showFix, setShowFix] = useState(false)
  const [showContent, setShowContent] = useState(false)
  const plan = section.fix_plan ?? []

  // The section text for the tools is prepared by the server (captions left out, length limited) and passed on as it is.
  const handleCalibrateSection = (): void => {
    if (section.tool_text) {
      navigate('/calibrate', {
        state: {
          text: section.tool_text,
          journal: targetJournal,
          ...(field ? { field } : {}),
          focus: {
            section: section.title || sectionLabel(name),
            issue: section.issue ?? section.weakness ?? '',
            fix: section.fix ?? '',
            // every issue of the section with how to fix it: the Calibrator resolves each one
            ...(plan.length > 0 ? { steps: plan } : {}),
          },
          notes: section.tool_notes ?? [],
          ...(copy ? { document: copy } : {}),
        },
      })
      return
    }
    const promptSample = `[${sectionLabel(name)} Section]\nIssue to address: ${section.issue ?? 'Improve scientific register'}\nTarget remediation: ${section.fix ?? 'Align with journal standard'}`
    navigate('/calibrate', {
      state: {
        text: promptSample,
        journal: targetJournal,
      },
    })
  }

  const handleHeatmapSection = (): void => {
    if (section.tool_text) {
      navigate('/heatmap', {
        state: {
          text: section.tool_text,
          journal: targetJournal,
          ...(field ? { field } : {}),
          notes: section.tool_notes ?? [],
        },
      })
      return
    }
    const promptSample = `[${sectionLabel(name)} Section]\nIssue to address: ${section.issue ?? 'Analyze sentence rhythm and transition density'}\nRemediation focus: ${section.fix ?? 'Vary sentence length and clarify active agency'}`
    navigate('/heatmap', {
      state: {
        text: promptSample,
        journal: targetJournal,
      },
    })
  }
  return (
    <div>
      <div className="flex items-center gap-3">
        <div className="w-28 shrink-0">
          <p className="break-words text-sm font-medium">{section.title || sectionLabel(name)}</p>
          {section.part === 'appendix' || section.label || section.page ? (
            <p className={`text-[10px] ${section.part === 'appendix' ? 'text-amber-700' : 'text-gray-400'}`}>
              {section.part === 'appendix' ? `Appendix${section.label ? ` ${section.label}` : ''}` : section.label ? `Section ${section.label}` : ''}
              {section.page ? `${section.part === 'appendix' || section.label ? ' · ' : ''}p. ${section.page}` : ''}
            </p>
          ) : null}
        </div>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-100">
          <div className={`h-full ${barClass(section.score)}`} style={{ width: `${width}%` }} />
        </div>
        <span className="w-8 text-right text-sm text-gray-700">{section.score}</span>
      </div>
      {readerMode ? (
        <div className="mt-1 space-y-1 pl-0 sm:pl-[7.5rem]">
          {section.strength ? <p className="text-sm text-green-700">→ {section.strength}</p> : null}
          {section.weakness ? <p className="text-sm text-amber-700">⚠ {section.weakness}</p> : null}
        </div>
      ) : (
        <div className="mt-1 space-y-1 sm:pl-[7.5rem]">
          {section.strength ? <p className="text-sm text-green-700">✓ {section.strength}</p> : null}
          {section.issue && !section.summary ? (
            <p className="text-sm text-gray-500">
              {section.score < SUGGESTION_SCORE ? '⚠' : '•'} {section.issue}
            </p>
          ) : null}
          {section.fix || plan.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowFix((value) => !value)}
                className="text-xs text-stone-500 hover:text-stone-800 underline mr-1"
              >
                {showFix ? 'Hide fix' : 'How to fix'}
              </button>
              {name.toLowerCase() === 'abstract' && (
                <button
                  onClick={() =>
                    navigate('/forge', {
                      state: {
                        text: `[Abstract Section]\nIssue to address: ${section.issue ?? 'Write 3 abstract versions'}\nRemediation focus: ${section.fix ?? 'Discoverability, Clarity, and High-Impact Narrative'}`,
                        journal: targetJournal,
                      },
                    })
                  }
                  className="inline-flex items-center gap-1 rounded border border-purple-300 bg-purple-50 px-2 py-0.5 text-[11px] font-semibold text-purple-900 hover:bg-purple-100 transition"
                >
                  <span>Forge 3 Abstracts</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleHeatmapSection}
                className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] font-medium text-stone-700 hover:bg-stone-50 transition"
              >
                <span>Heatmap</span>
              </button>
              <button
                type="button"
                onClick={handleCalibrateSection}
                className="inline-flex items-center gap-1 rounded bg-primary-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-primary-700 transition"
              >
                <span>Calibrate {section.title || sectionLabel(name)}</span>
              </button>
              {showFix && plan.length > 0 ? <FixPlan plan={plan} /> : null}
              {showFix && plan.length === 0 && section.fix ? (
                <p className="w-full mt-1 text-sm text-sky-700">→ {section.fix}</p>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
      {section.summary || section.strengths?.length || section.findings?.length ? <SectionReviewBlock section={section} /> : null}
      {section.checks && section.checks.length > 0 ? <SectionChecklist checks={section.checks} /> : null}
      {section.content ? (
        <div className="mt-1.5 sm:pl-[7.5rem]">
          <button
            type="button"
            onClick={() => setShowContent((value) => !value)}
            aria-expanded={showContent}
            className="text-xs text-stone-500 underline hover:text-stone-800"
          >
            {showContent ? 'Hide content ▴' : 'Show content ▾'}
          </button>
          {showContent ? (
            <div className="mt-1.5 rounded-lg border border-gray-200 bg-gray-50 p-3">
              <p className="text-xs text-gray-500">
                {section.word_count != null ? `${section.word_count.toLocaleString()} words` : null}
                {section.start_pct != null && section.end_pct != null
                  ? ` · covers ${section.start_pct}%–${section.end_pct}% of the paper`
                  : null}
                {section.source === 'derived' ? ' · runs until the next section starts, so the end is approximate' : null}
              </p>
              <div className="mt-2 max-h-72 space-y-2 overflow-auto text-xs leading-relaxed text-gray-700">
                {section.content.split(/\n{2,}/).map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
              {section.content_truncated ? (
                <p className="mt-2 text-xs text-gray-400">Shortened: only the first part of this section is shown.</p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function formatWhen(iso?: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : ` on ${date.toLocaleString()}`
}

const ISSUE_STATUS: Record<string, { label: string; className: string }> = {
  resolved: { label: 'Resolved', className: 'bg-green-50 text-green-700' },
  partly_resolved: { label: 'Partly resolved', className: 'bg-amber-50 text-amber-800' },
  open: { label: 'Still open', className: 'bg-red-50 text-red-700' },
  not_assessed: { label: 'Not assessed', className: 'bg-gray-100 text-gray-600' },
}

function Delta({ before, after }: { before: number | null; after: number | null }): ReactElement {
  if (before == null || after == null) {
    return <span className="text-xs text-gray-400">{before == null ? 'new' : 'not in this version'}</span>
  }
  const change = after - before
  const tone = change > 0 ? 'text-green-700' : change < 0 ? 'text-red-700' : 'text-gray-500'
  return (
    <span className="text-xs tabular-nums text-gray-700">
      {before} → {after}{' '}
      <span className={tone}>({change > 0 ? '+' : ''}{change})</span>
    </span>
  )
}

function ChangeList({ title, items, labels }: { title: string; items: ScoreChange[]; labels?: Record<string, string> }): ReactElement | null {
  if (items.length === 0) return null
  return (
    <div className="mt-3">
      <p className="text-[10px] font-bold uppercase tracking-wide text-gray-500">{title}</p>
      <ul className="mt-1 space-y-1">
        {items.map((item) => (
          <li key={item.name} className="flex items-center justify-between gap-3 text-sm">
            <span className="text-gray-800">{labels?.[item.name] ?? sectionLabel(item.name)}</span>
            <Delta before={item.before} after={item.after} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function RevisionPanel({ revision }: { revision: RevisionComparison }): ReactElement {
  const resolved = revision.issues.filter((issue) => issue.status === 'resolved').length
  return (
    <section className="mt-4 rounded-xl border border-sky-200 bg-sky-50/40 p-5">
      <p className="text-xs font-semibold uppercase tracking-wider text-sky-900">
        {revision.same_file ? 'Same file as before' : 'Revised version recognised'}
      </p>
      <p className="mt-1 text-sm text-gray-700">
        {revision.same_file
          ? `You analysed this same file${formatWhen(revision.previous_analysed_at)}. Differences below come from the analysis itself, not from your paper.`
          : `This looks like a new version of “${revision.previous_filename}”, analysed${formatWhen(revision.previous_analysed_at)} (about ${Math.round(revision.similarity * 100)}% of the text is unchanged).`}
      </p>
      {!revision.same_journal ? (
        <p className="mt-1 text-xs text-amber-800">
          The earlier analysis was for {revision.previous_journal}, so the scores were judged against a different journal.
        </p>
      ) : null}
      <div className="mt-3 flex items-center justify-between rounded-lg bg-white px-3 py-2">
        <span className="text-sm font-medium text-gray-900">Overall score</span>
        <Delta before={revision.score_before} after={revision.score_after} />
      </div>
      <ChangeList title="Criteria" items={revision.criteria} labels={CRITERION_LABEL} />
      <ChangeList title="Sections" items={revision.sections} />
      {revision.issues.length > 0 ? (
        <div className="mt-3">
          <p className="text-[10px] font-bold uppercase tracking-wide text-gray-500">
            Issues raised last time · {resolved} of {revision.issues.length} resolved
          </p>
          <ul className="mt-1 space-y-2">
            {revision.issues.map((issue, index) => {
              const status = ISSUE_STATUS[issue.status] ?? ISSUE_STATUS.not_assessed
              return (
                <li key={index} className="rounded-lg border border-gray-200 bg-white p-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm text-gray-800">{issue.problem}</p>
                    <Chip className={status.className}>{status.label}</Chip>
                  </div>
                  {issue.note ? <p className="mt-1 text-xs text-gray-500">{issue.note}</p> : null}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </section>
  )
}

const SECTION_NAME: Record<string, string> = {
  abstract: 'Abstract',
  introduction: 'Introduction',
  methods: 'Methods',
  results: 'Results',
  discussion: 'Discussion',
}

const CELL_LINE_STATUS: Record<string, { label: string; className: string }> = {
  problematic: { label: 'problematic', className: 'bg-red-50 text-red-700' },
  no_known_problem: { label: 'no known problem', className: 'bg-green-50 text-green-700' },
  not_found: { label: 'no exact record', className: 'bg-gray-100 text-gray-600' },
  not_checked: { label: 'not checked', className: 'bg-gray-100 text-gray-600' },
}

/** What code found by comparing the paper's own values, and the cell lines looked up in Cellosaurus. */
function ConsistencyPanel({ report }: { report: ConsistencyReport }): ReactElement {
  if (report.status === 'not_checked') {
    return <p className="text-sm text-gray-500">{report.note || 'The consistency check could not be completed this time.'}</p>
  }
  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-500">
        {report.facts_checked} values were read from your manuscript and compared across its sections by code. Every
        item below quotes the passages it rests on.
      </p>
      {report.findings.length === 0 ? (
        <p className="text-sm text-gray-700">No inconsistencies found between the values the paper gives.</p>
      ) : (
        <ul className="space-y-2">
          {report.findings.map((finding) => (
            <li
              key={finding.message}
              className={`rounded-lg border p-3 ${finding.severity === 'major' ? 'border-amber-200 bg-amber-50' : 'border-gray-200 bg-gray-50'}`}
            >
              <p className="text-sm text-gray-900">{finding.message}</p>
              <ul className="mt-2 space-y-1">
                {finding.quotes.map((quote) => (
                  <li key={`${quote.section}-${quote.quote}`} className="text-xs text-gray-600">
                    <span className="font-medium">{SECTION_NAME[quote.section] ?? (quote.section || 'Text')}:</span>{' '}
                    “{quote.quote}”
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {report.cell_lines.length > 0 ? (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-600">Cell lines (Cellosaurus)</p>
          <ul className="mt-1 space-y-1">
            {report.cell_lines.map((line) => {
              const status = CELL_LINE_STATUS[line.status] ?? CELL_LINE_STATUS.not_checked
              return (
                <li key={line.name} className="text-xs text-gray-700">
                  <span className="font-medium">{line.name}</span>{' '}
                  <Chip className={status.className}>{status.label}</Chip>
                  {line.accession ? (
                    <a
                      className="ml-1 underline"
                      href={`https://www.cellosaurus.org/${line.accession}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {line.accession}
                    </a>
                  ) : null}
                  {line.note ? <span className="block text-red-700">{line.note}</span> : null}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

/** The paper's own competing-interest and funding statements: context for the reader, never a fault. */
function DisclosuresPanel({ disclosures }: { disclosures: Disclosures }): ReactElement {
  return (
    <div className="space-y-2 text-sm text-gray-800">
      {disclosures.interests.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {disclosures.interests.map((kind) => (
            <Chip key={kind} className="bg-sky-50 text-sky-800">{kind}</Chip>
          ))}
        </div>
      ) : disclosures.declares_none ? (
        <p className="text-xs text-gray-500">The authors declare no competing interests.</p>
      ) : null}
      {disclosures.competing_interests ? (
        <p><span className="font-medium">Competing interests:</span> {disclosures.competing_interests}</p>
      ) : null}
      {disclosures.funding ? (
        <p><span className="font-medium">Funding:</span> {disclosures.funding}</p>
      ) : null}
      <p className="text-xs text-gray-500">
        Quoted from the paper. A disclosed interest is context for weighing the claims, not a sign of misconduct, and
        it does not change the score.
      </p>
    </div>
  )
}

const NOTICE_SOURCE: Record<string, string> = {
  publisher: 'publisher',
  'retraction-watch': 'Retraction Watch',
}

/** The publication record, shown above everything else: it decides what the score cannot. */
function IntegrityBanner({ integrity }: { integrity: PublicationStatus }): ReactElement | null {
  const where = [integrity.journal, integrity.year ? `(${integrity.year})` : ''].filter(Boolean).join(' ')
  const doiLink = integrity.doi ? (
    <a className="underline" href={`https://doi.org/${integrity.doi}`} target="_blank" rel="noreferrer">
      {integrity.doi}
    </a>
  ) : null
  const notices = (integrity.notices ?? []).filter((n) => n.type !== 'correction' || integrity.status === 'corrected')
  const noticeList =
    notices.length > 0 ? (
      <ul className="mt-2 space-y-1">
        {notices.map((notice) => (
          <li key={`${notice.type}-${notice.doi ?? ''}`} className="text-xs">
            {notice.label || notice.type}
            {notice.date ? ` · ${notice.date}` : ''}
            {notice.source
              ? ` · ${notice.source.split(', ').map((s) => NOTICE_SOURCE[s] ?? s).join(' and ')}`
              : ''}
            {notice.doi ? (
              <>
                {' · '}
                <a className="underline" href={`https://doi.org/${notice.doi}`} target="_blank" rel="noreferrer">
                  read the notice
                </a>
              </>
            ) : null}
          </li>
        ))}
      </ul>
    ) : null
  const marks = (integrity.file_marks ?? []).map((m) => `"${m.text}"`).join(', ')
  const notes = (integrity.notes ?? []).map((note) => (
    <p key={note} className="mt-1 text-xs opacity-80">{note}</p>
  ))

  if (integrity.status === 'retracted') {
    return (
      <section className="mt-4 rounded-xl border-2 border-red-300 bg-red-50 p-4 text-red-900">
        <p className="text-sm font-semibold">
          {integrity.is_notice ? 'This file is a retraction notice' : 'This article has been retracted'}
        </p>
        <p className="mt-1 text-sm">
          {where ? `Published in ${where}` : 'The publication record'}
          {doiLink ? <> · {doiLink}</> : null}
          {marks ? ` · the file is marked ${marks}` : ''}. Its findings should not be relied on or cited as valid,
          and no recommendation is made. The analysis below describes the text only.
        </p>
        {noticeList}
        {notes}
      </section>
    )
  }
  if (integrity.status === 'expression_of_concern') {
    return (
      <section className="mt-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-4 text-amber-900">
        <p className="text-sm font-semibold">The publisher has issued an expression of concern</p>
        <p className="mt-1 text-sm">
          {where ? `Published in ${where}` : 'The publication record'}
          {doiLink ? <> · {doiLink}</> : null}. The score is capped until the concern is resolved.
        </p>
        {noticeList}
        {notes}
      </section>
    )
  }
  if (integrity.status === 'published' || integrity.status === 'corrected') {
    return (
      <section className="mt-4 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sky-900">
        <p className="text-sm font-semibold">
          Already published{where ? ` in ${where}` : ''}
          {integrity.status === 'corrected' ? ', with a correction' : ''}
        </p>
        <p className="mt-1 text-sm">
          {doiLink ? <>DOI {doiLink}. </> : null}
          {integrity.at_target_journal
            ? 'It passed peer review in this journal, so nothing in it is treated as a desk rejection here.'
            : 'It passed peer review there. Your target journal is a different one, so scope and level are judged for it.'}
        </p>
        {integrity.status === 'corrected' ? noticeList : null}
        {notes}
      </section>
    )
  }
  if (integrity.status === 'not_checked' && (integrity.notes ?? []).length > 0) {
    return (
      <section className="mt-4 rounded-xl border border-gray-200 bg-gray-50 p-3 text-gray-700">
        <p className="text-xs">Publication status not checked: {(integrity.notes ?? []).join(' ')}</p>
      </section>
    )
  }
  return null
}

function ReasonCard({
  item,
  targetJournal,
  field,
  sectionText,
  copy,
}: {
  item: RejectionReason
  targetJournal: string
  field?: string | null
  /** The whole section's tool text, used when the server found no paragraphs around the evidence. */
  sectionText?: string | null
  /** The section of the working copy the evidence sits in, so the fix can be written back into the paper. */
  copy?: { documentId: string; sectionId: string } | null
}): ReactElement {
  const navigate = useNavigate()
  const style = SEVERITY_STYLE[item.severity]

  // The text of the manuscript the reason is about goes to the Calibrator, with the reason as its focus.
  const handleFixReason = (): void => {
    const text = item.tool_text || sectionText
    const focus = {
      section: item.section ? sectionLabel(item.section) : 'Passage under review',
      issue: item.problem || item.reason,
      fix: item.solution || item.fix,
    }
    if (text || copy) {
      navigate('/calibrate', {
        state: {
          text: text ?? '',
          journal: targetJournal,
          ...(field ? { field } : {}),
          focus,
          notes: item.tool_text ? item.tool_notes ?? [] : [],
          ...(copy ? { document: copy, ...(item.evidence ? { evidence: item.evidence } : {}) } : {}),
        },
      })
      return
    }
    // Neither the paragraphs nor the section could be found: start from the quoted passage itself.
    navigate('/calibrate', {
      state: {
        text: item.evidence ?? '',
        journal: targetJournal,
        ...(field ? { field } : {}),
        focus,
      },
    })
  }

  return (
    <article className={`rounded-lg border border-gray-200 border-l-4 p-3.5 ${style.border}`}>
      <div className="flex items-center justify-between">
        <p className={`text-[10px] font-bold uppercase tracking-wide ${style.label}`}>
          {style.name}
          {item.origin && item.origin !== 'model' ? (
            <span className="ml-2 rounded bg-white/70 px-1.5 py-0.5 text-[9px] font-semibold normal-case tracking-normal text-gray-600">
              {item.origin === 'publication_record'
                ? 'from the publication record'
                : item.origin === 'evidence_ledger'
                  ? 'from the section-by-section check of the paper’s claims'
                  : 'found by comparing the paper’s own values'}
            </span>
          ) : null}
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              navigate('/rebuttal', {
                state: {
                  rejection_reason: `${item.problem || item.reason}${item.impact ? `\nImpact: ${item.impact}` : ''}\nSuggested remediation: ${item.solution || item.fix}`,
                  journal: targetJournal,
                },
              })
            }
            className="inline-flex items-center gap-1 rounded border border-stone-300 bg-white px-2 py-0.5 text-[10.5px] font-medium text-stone-700 hover:bg-stone-50 transition"
          >
            <span>Draft Rebuttal Strategy</span>
          </button>
          <button
            type="button"
            onClick={handleFixReason}
            className="inline-flex items-center gap-1 rounded bg-primary-600 px-2 py-0.5 text-[10.5px] font-semibold text-white hover:bg-primary-700 transition"
          >
            <span>Fix with Calibrator</span>
          </button>
        </div>
      </div>
      <p className="mt-1.5 text-[10px] font-bold uppercase tracking-wide text-gray-500">Problem</p>
      <p className="text-sm font-medium text-gray-800">{item.problem || item.reason}</p>
      {item.evidence ? (
        <>
          <p className="mt-2 text-[10px] font-bold uppercase tracking-wide text-gray-500">
            Evidence{item.location ? ` · ${item.location}` : ''}
          </p>
          <blockquote className="border-l-2 border-gray-300 pl-2.5 text-xs italic text-gray-600">
            “{item.evidence}”
          </blockquote>
        </>
      ) : null}
      {item.impact ? (
        <>
          <p className="mt-2 text-[10px] font-bold uppercase tracking-wide text-gray-500">
            Impact{item.impact_area ? ` · ${IMPACT_AREA_LABEL[item.impact_area] ?? item.impact_area}` : ''}
          </p>
          <p className="text-sm text-gray-700">{item.impact}</p>
        </>
      ) : null}
      <p className="mt-2 text-[10px] font-bold uppercase tracking-wide text-gray-500">Solution</p>
      <p className="text-sm text-sky-700">→ {item.solution || item.fix}</p>
    </article>
  )
}
