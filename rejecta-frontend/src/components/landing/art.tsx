/** The landing page's pictures. They are examples of what each tool shows, not results from a real paper. */
import type { ReactElement } from 'react'
import { delay } from './Reveal'

/** Professor Frowns as the design draws him, blinking and writing. The report uses <Frowns>. */
export function FrownsPortrait(): ReactElement {
  const ink = '#2a1e3c'
  return (
    <svg width="150" height="150" viewBox="0 0 130 130" role="img" aria-label="Professor Frowns" className="mx-auto block">
      <g fill="#fff" stroke={ink} strokeWidth="2.4">
        <circle cx="65" cy="54" r="40" />
        <circle cx="50" cy="52" r="12.5" />
        <circle cx="80" cy="52" r="12.5" />
      </g>
      <g fill="none" stroke={ink} strokeWidth="2.4" strokeLinecap="round">
        <path d="M62.5 52h5M37.5 50 30 46M92.5 50l7.5-4M41 37q7-5 14 0M75 37q7-5 14 0M56 74q9-6 18 0" />
        <rect x="24" y="92" width="20" height="24" rx="2" />
        <path d="M28 99h12M28 104h12M28 109h8" />
      </g>
      <g className="lp-blink" fill={ink}>
        <circle cx="50" cy="52" r="3.4" />
        <circle cx="80" cy="52" r="3.4" />
      </g>
      <g className="lp-pen">
        <path d="m92 114 14-18" fill="none" stroke={ink} strokeWidth="2.4" strokeLinecap="round" />
        <path d="m104 94 5-2-2 5z" fill="#ff785a" />
      </g>
    </svg>
  )
}

export function CalibratorArt(): ReactElement {
  return (
    <div>
      <p className="text-xs font-semibold text-gray-600">Calibration intensity</p>
      <div className="relative mx-2 mt-4 h-2 rounded-full bg-gray-200">
        <span className="lp-fill absolute inset-y-0 left-0 w-1/2 rounded-full bg-lav" />
        <span className="lp-knob absolute -top-1 left-1/2 -ml-2 h-4 w-4 rounded-full bg-primary-700 ring-4 ring-lav-bg" />
      </div>
      <div className="mt-2 flex justify-between text-xs text-gray-600">
        <span>Polish</span>
        <span className="font-semibold text-primary-700">Rewrite</span>
        <span>Restructure</span>
      </div>
      <p className="mt-5 border-t border-gray-100 pt-3 text-xs font-semibold text-gray-600">Protected, then checked</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {['n = 3', 'p < 0.01', '87 ± 2 %', '[12]', 'E = mc²'].map((item, index) => (
          <span key={item} className="rounded-lg border border-gray-200 bg-paper px-2.5 py-1 font-mono text-xs">
            {item}{' '}
            <span className="lp-pop inline-block text-green-600" style={delay(2.2 + index * 0.25)}>
              ✓
            </span>
          </span>
        ))}
      </div>
    </div>
  )
}

const HEAT = [
  [0.2, 0.25, 0.15, 0.3, 0.5, 0.35],
  [0.75, 0.8, 0.7, 0.85, 0.6, 0.7],
  [0.15, 0.2, 0.1, 0.18, 0.25, 0.2],
  [0.35, 0.3, 0.4, 0.45, 0.3, 0.38],
  [0.6, 0.55, 0.5, 0.65, 0.7, 0.6],
  [0.8, 0.75, 0.7, 0.85, 0.78, 0.72],
]

/** Green (little signal) to red (much signal). */
function heatColor(value: number): string {
  const low = [46, 158, 110]
  const high = [216, 80, 58]
  return `rgb(${low.map((c, i) => Math.round(c + (high[i] - c) * value)).join(',')})`
}

export function HeatmapArt(): ReactElement {
  return (
    <div>
      <p className="mb-2 font-mono text-[11px] text-gray-500">STYLE SIGNAL BY SENTENCE · low → high</p>
      <div className="grid grid-cols-6 gap-[5px]" aria-hidden="true">
        {HEAT.flatMap((row, r) =>
          row.map((value, c) => (
            <span key={`${r}-${c}`} className="h-[26px] rounded-[5px] bg-gray-100">
              <span
                className="lp-pop block h-full rounded-[5px]"
                style={{ ...delay(0.2 + (r + c) * 0.11), background: heatColor(value), opacity: 0.55 + value * 0.45 }}
              />
            </span>
          )),
        )}
      </div>
      <p className="mt-4 border-t border-gray-100 pt-3 text-[12.5px] text-gray-600">
        Each flagged sentence comes with the reason, for you to revise yourself.
      </p>
    </div>
  )
}

export function ForgeArt(): ReactElement {
  const blocks: [string, string[]][] = [
    ['DISCOVERABILITY', ['92%', '78%']],
    ['CLARITY', ['85%', '60%']],
    ['HIGH-IMPACT', ['95%', '70%']],
  ]
  return (
    <div className="space-y-2.5">
      {blocks.map(([label, lines], block) => (
        <div
          key={label}
          className="lp-slide rounded-[9px] border border-dashed border-gray-200 px-3 py-2.5"
          style={delay(0.2 + block * 0.55)}
        >
          <p className="font-mono text-[10px] tracking-wider text-coral-dark">{label}</p>
          {lines.map((width, line) => (
            <div
              key={width}
              className="lp-grow-x mt-2 h-[7px] rounded-full bg-gray-200"
              style={{ ...delay(0.45 + block * 0.55 + line * 0.2), width }}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

export function RebuttalArt(): ReactElement {
  return (
    <div>
      <p className="mb-2 font-mono text-[11px] text-gray-500">REVIEWER 2 · COMMENT 3</p>
      <p
        className="lp-slide rounded-lg border-l-[3px] border-red-500 bg-red-50 px-3 py-2.5 text-[13px]"
        style={delay(0.3)}
      >
        “The authors provide no error analysis for the retention measurements.”
      </p>
      <p
        className="lp-slide mt-2.5 rounded-lg border-l-[3px] border-green-500 bg-green-50 px-3 py-2.5 text-[13px]"
        style={delay(1.4)}
      >
        <b>Response.</b> We thank the reviewer. We propose to report the number of replicates and a measure of spread for
        each retention value, and to describe the measurement protocol in the Methods.
      </p>
    </div>
  )
}

/** Shapes only: no numbers and no names, so nothing here can be read as someone's record. */
export function AuthorArt(): ReactElement {
  const years = [22, 34, 30, 48, 55, 46, 70, 88]
  const journals = ['88%', '62%', '40%']
  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {['Papers', 'Citations', 'h-index', 'i10-index'].map((label, index) => (
          <div key={label} className="lp-pop rounded-lg bg-paper px-3 py-2.5" style={delay(0.15 + index * 0.15)}>
            <span className="block h-3 w-9 rounded-full bg-lav" aria-hidden="true" />
            <span className="mt-2 block text-xs text-gray-500">{label}</span>
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs font-semibold text-gray-600">Papers per year</p>
      <div className="mt-2 flex h-24 items-end gap-2 border-b border-gray-200" aria-hidden="true">
        {years.map((height, index) => (
          <span
            key={index}
            className="lp-grow-y flex-1 rounded-t bg-primary-700"
            style={{ ...delay(0.5 + index * 0.1), height: `${height}%` }}
          />
        ))}
      </div>
      <p className="mt-4 text-xs font-semibold text-gray-600">Top journals</p>
      <div className="mt-2 space-y-2" aria-hidden="true">
        {journals.map((width, index) => (
          <div key={width} className="h-1.5 rounded-full bg-gray-100">
            <div className="lp-grow-x h-1.5 rounded-full bg-coral" style={{ ...delay(1.3 + index * 0.2), width }} />
          </div>
        ))}
      </div>
    </div>
  )
}
