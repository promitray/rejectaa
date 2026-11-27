import { useState } from 'react'
import type { ReactElement } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { forgeAbstract } from '../api'
import { ToolWait } from '../components/Loaders'
import type { AbstractForgeResponse, AbstractVariantDetail } from '../types'
import FormattedMathText from '../components/FormattedMathText'
import { ToolHeader } from '../components/design'

export default function Forge(): ReactElement {
  const location = useLocation()
  const navigate = useNavigate()
  const state = location.state as {
    text?: string
    methodology?: string
    journal?: string
    field?: string
  } | null

  const [abstractDraft, setAbstractDraft] = useState<string>(state?.text ?? '')
  const [methodology, setMethodology] = useState<string>(state?.methodology ?? '')
  const [journal, setJournal] = useState<string>(state?.journal ?? '')
  const [field, setField] = useState<string>(state?.field ?? '')
  const [maxWords, setMaxWords] = useState<string>('')
  const [loading, setLoading] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<AbstractForgeResponse | null>(null)
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null)

  const handleForge = async (): Promise<void> => {
    if (!abstractDraft.trim() || abstractDraft.trim().length < 20) {
      setError('Please provide an abstract draft of at least 20 characters.')
      return
    }
    setError(null)
    setLoading(true)
    try {
      const res = await forgeAbstract({
        abstract_draft: abstractDraft,
        ...(methodology.trim() ? { methodology_context: methodology } : {}),
        ...(journal.trim() ? { journal: journal.trim() } : {}),
        ...(field.trim() ? { field: field.trim() } : {}),
        ...(Number(maxWords) >= 30 && Number(maxWords) <= 600 ? { max_words: Number(maxWords) } : {}),
      })
      setResult(res)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Abstract Forge synthesis failed')
    } finally {
      setLoading(false)
    }
  }


  const handleCopy = async (textToCopy: string, index: number): Promise<void> => {
    await navigator.clipboard.writeText(textToCopy)
    setCopiedIndex(index)
    setTimeout(() => setCopiedIndex(null), 2000)
  }

  const handleSendToCalibrator = (variantText: string): void => {
    navigate('/calibrate', {
      state: {
        text: variantText,
        journal,
        field,
      },
    })
  }

  const handleSendToHeatmap = (variantText: string): void => {
    navigate('/heatmap', {
      state: {
        text: variantText,
        journal,
        field,
      },
    })
  }

  return (
    <div className="max-w-wrap mx-auto px-4 py-8">
      <ToolHeader
        name="Abstract Forge"
        headline="Forge an abstract that gets read."
        summary="Three versions of your abstract from your own draft: for search, for clarity, and for a broad audience."
      />

      {/* Control Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6 p-4 rounded-lg bg-stone-50 border border-stone-200">
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 mb-1">
            Target Venue / Bar
          </label>
          <input
            type="text"
            value={journal}
            onChange={(e) => setJournal(e.target.value)}
            placeholder="e.g. Polymer Chemistry"
            className="w-full text-sm px-3 py-2 border border-stone-300 rounded bg-white focus:outline-none focus:ring-1 focus:ring-primary-600"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 mb-1">
            Field / Discipline
          </label>
          <input
            type="text"
            value={field}
            onChange={(e) => setField(e.target.value)}
            placeholder="e.g. Polymer chemistry"
            className="w-full text-sm px-3 py-2 border border-stone-300 rounded bg-white focus:outline-none focus:ring-1 focus:ring-primary-600"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-stone-600 mb-1">
            Max words <span className="normal-case font-normal text-stone-400">(journal limit, optional)</span>
          </label>
          <input
            type="number"
            min={30}
            max={600}
            value={maxWords}
            onChange={(e) => setMaxWords(e.target.value)}
            placeholder="e.g. 150"
            className="w-full text-sm px-3 py-2 border border-stone-300 rounded bg-white focus:outline-none focus:ring-1 focus:ring-primary-600"
          />
        </div>

        <div className="flex items-end">
          <button
            type="button"
            disabled={loading}
            onClick={handleForge}
            className="w-full py-2.5 px-4 rounded bg-primary-600 text-white text-xs font-semibold tracking-wider uppercase hover:bg-primary-700 disabled:opacity-50 transition"
          >
            {loading ? 'Writing 3 versions...' : 'Write 3 abstract versions'}
          </button>
        </div>
      </div>

      {/* Input Drawers */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        <div className="p-4 bg-white rounded-lg border border-stone-200 shadow-sm">
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold uppercase tracking-wider text-stone-700">
              Current Abstract Draft / Findings
            </label>
            <span className="text-xs text-stone-400">
              {abstractDraft.trim() ? `${abstractDraft.trim().split(/\s+/).length} words` : '0 words'}
            </span>
          </div>
          <textarea
            value={abstractDraft}
            onChange={(e) => setAbstractDraft(e.target.value)}
            rows={4}
            className="w-full p-2.5 font-sans text-xs text-stone-800 border border-stone-300 rounded bg-stone-50/50 resize-y focus:outline-none focus:ring-1 focus:ring-primary-600 leading-relaxed"
            placeholder="Paste your current draft abstract here..."
          />
        </div>

        <div className="p-4 bg-white rounded-lg border border-stone-200 shadow-sm">
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-semibold uppercase tracking-wider text-stone-700">
              Methodology & Technical Context (Optional)
            </label>
            <span className="text-xs text-stone-400">Contextual anchor</span>
          </div>
          <textarea
            value={methodology}
            onChange={(e) => setMethodology(e.target.value)}
            rows={4}
            className="w-full p-2.5 font-sans text-xs text-stone-800 border border-stone-300 rounded bg-stone-50/50 resize-y focus:outline-none focus:ring-1 focus:ring-primary-600 leading-relaxed"
            placeholder="Key datasets, hardware setups, or boundary conditions..."
          />
        </div>
      </div>

      {/* Error alert */}
      {error && (
        <div className="mb-6 p-3 rounded bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      <ToolWait
        loading={loading}
        hasResult={!!result}
        title="Forging abstracts"
        steps={['Reading your abstract', 'Writing the discoverability version', 'Writing the clarity version', 'Writing the high-impact version', 'Checking facts against your draft']}
      >
      {/* Comparative Summary Strip */}
      {result && (
        <div className="mb-8 p-4 rounded-lg bg-primary-50 border border-primary-200 text-stone-900 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-widest bg-primary-100 px-2 py-0.5 rounded text-primary-800">
                Comparison
              </span>
              <span className="text-xs text-stone-700 font-mono">
                {result.invariant_telemetry?.summary_label ??
                  (result.invariants_preserved_count > 0
                    ? `✓ ${result.invariants_preserved_count} protected items verified`
                    : '• No protected items found')}
              </span>
            </div>
            <p className="text-xs text-stone-600 leading-relaxed max-w-3xl">
              {result.comparative_summary}
            </p>
            {result.fact_inventory?.has_tradeoffs && (
              <div className="text-[11px] text-amber-700 flex items-center gap-1.5">
                <span>⚠ Protected Trade-off / Limitation:</span>
                <span className="italic">
                  {result.fact_inventory.explicit_tradeoffs.join('; ')}
                </span>
              </div>
            )}
          </div>
          <div className="text-right shrink-0">
            <div className="text-xl font-bold text-primary-700">3 versions</div>
            <div className="text-[10px] uppercase text-stone-500 tracking-wider">
              Venue: {result.target_journal}
            </div>
          </div>
        </div>
      )}
      {/* 3-Card Interactive Matrix */}
      {result && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {result.variants.map((v: AbstractVariantDetail, idx: number) => {
            const isSEO = v.variant_type === 'discoverability_seo'
            const isClarity = v.variant_type === 'clarity_direct'
            const badgeBg = isSEO
              ? 'bg-sky-50 text-sky-800 border-sky-200'
              : isClarity
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-purple-50 text-purple-800 border-purple-200'

            return (
              <div
                key={v.variant_type}
                className="flex flex-col justify-between bg-white border border-stone-300 rounded-xl p-5 shadow-sm hover:shadow-md transition"
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div>
                      <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded border ${badgeBg}`}>
                        {v.title_label}
                      </span>
                      <p className="text-[11px] text-stone-500 mt-1 font-medium">
                        Target: {v.target_persona}
                      </p>
                    </div>
                    {/* Editorial Readiness Score Pill */}
                    <div className="text-right shrink-0 relative group">
                      <div className="text-lg font-bold text-stone-900 leading-none">
                        {v.readiness_index?.overall_readiness_score ?? v.predicted_acceptance_score}
                      </div>
                      <div className="text-[9px] uppercase tracking-wider text-stone-500 mt-0.5 font-semibold">
                        Faithfulness
                      </div>
                      <div className="hidden group-hover:block absolute right-0 top-full mt-1.5 w-60 p-2.5 bg-stone-900 text-stone-100 text-[10.5px] rounded shadow-xl z-20 text-left">
                        <div className="font-semibold text-white mb-1">Checked against your draft:</div>
                        <div className="space-y-0.5 text-stone-300">
                          <div>• Facts kept: {v.readiness_index?.empirical_anchoring ?? '–'}%</div>
                          <div>• Claims not strengthened: {v.readiness_index?.comparison_grounding ?? '–'}%</div>
                          <div>• Limitations & qualifiers kept: {v.readiness_index?.tradeoff_retention ?? '–'}%</div>
                          <div>• Nothing added, within length: {v.readiness_index?.narrative_discipline ?? '–'}%</div>
                        </div>
                        <div className="text-[9.5px] text-stone-400 mt-1 pt-1 border-t border-stone-800">
                          Computed from checks of this version against your draft. It does not predict acceptance.
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Highlights Bullet Tags */}
                  <div className="flex flex-wrap gap-1.5 mb-3.5">
                    {v.key_highlights.map((h, i) => (
                      <span
                        key={i}
                        className="text-[10px] bg-stone-100 text-stone-700 px-2 py-0.5 rounded font-mono"
                      >
                        • {h}
                      </span>
                    ))}
                  </div>

                  {/* Rendered Abstract Text with LaTeX support */}
                  <div className="p-3.5 bg-stone-50 rounded-lg border border-stone-200/80 text-[13.5px] leading-relaxed text-stone-900 font-sans tracking-[0.01em] min-h-[190px]">
                    {v.blocked ? (
                      <div className="text-rose-800 text-[12.5px]">
                        <p className="font-semibold">Not shown: this version lost a protected value.</p>
                        {(v.block_reasons ?? []).map((reason) => (
                          <p key={reason} className="mt-1">{reason}</p>
                        ))}
                      </div>
                    ) : (
                      <FormattedMathText text={v.abstract_text} />
                    )}
                  </div>
                  {v.warnings && v.warnings.length > 0 && (
                    <ul className="mt-2 space-y-1 rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
                      {v.warnings.map((w) => (
                        <li key={w}>⚠ {w}</li>
                      ))}
                    </ul>
                  )}

                  {/* Claim & Limitation Audit Badge */}
                  {v.claim_audit && (
                    <div className="mt-2.5 px-2.5 py-1.5 rounded text-[11px] flex items-center justify-between border bg-stone-50/80 border-stone-200">
                      <span className="text-stone-600 font-medium">Claim & Limitation Audit:</span>
                      <span
                        className={`font-semibold ${
                          v.claim_audit.is_faithful ? 'text-emerald-700' : 'text-amber-800'
                        }`}
                      >
                        {v.claim_audit.is_faithful ? '✓ No change of meaning found' : '⚠ Meaning changed: read the notes'}
                      </span>
                    </div>
                  )}

                  {/* SEO Keywords for Variant A */}
                  {v.seo_keywords && v.seo_keywords.length > 0 && (
                    <div className="mt-3 p-2.5 bg-sky-50/50 rounded border border-sky-100">
                      <span className="text-[10px] uppercase font-bold tracking-wider text-sky-900 block mb-1">
                        Indexing Keywords:
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {v.seo_keywords.map((kw, i) => (
                          <span
                            key={i}
                            className="text-[10.5px] bg-white text-sky-800 px-2 py-0.5 rounded border border-sky-200"
                          >
                            {kw}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-2 text-right">
                    <span className="text-[11px] text-stone-400 font-mono">
                      {v.word_count} words
                    </span>
                  </div>
                </div>

                {/* Card Actions Footer */}
                <div className="mt-5 pt-3 border-t border-stone-200 space-y-2">
                  <button
                    type="button"
                    disabled={v.blocked}
                    onClick={() => handleCopy(v.abstract_text, idx)}
                    className="disabled:opacity-40 w-full py-2 px-3 rounded bg-primary-600 text-white text-xs font-semibold uppercase tracking-wider hover:bg-primary-700 transition"
                  >
                    {copiedIndex === idx ? '✓ Copied to Clipboard' : 'Copy This Abstract'}
                  </button>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleSendToCalibrator(v.abstract_text)}
                      className="flex-1 py-1.5 px-2 rounded border border-stone-300 bg-white text-[11px] font-medium text-stone-700 hover:bg-stone-50 transition text-center"
                    >
                      Calibrate
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSendToHeatmap(v.abstract_text)}
                      className="flex-1 py-1.5 px-2 rounded border border-stone-300 bg-white text-[11px] font-medium text-stone-700 hover:bg-stone-50 transition text-center"
                    >
                      Heatmap
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
      </ToolWait>
    </div>
  )
}
