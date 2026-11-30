/** The public front page: what Rejecta is, how the desk review works, and what each tool does. */
import type { ReactElement, ReactNode } from 'react'
import { useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { AuthorArt, CalibratorArt, ForgeArt, FrownsPortrait, HeatmapArt, RebuttalArt } from '../components/landing/art'
import Reveal, { delay } from '../components/landing/Reveal'
import { Eyebrow } from '../components/design'
import '../components/landing/landing.css'

const GIVES = [
  {
    title: 'Citation Autopsy',
    body: 'Every reference checked against CrossRef, with an arXiv fallback. Verified, ghost, or unverified, before a reviewer finds the ones that don’t exist.',
    tone: 'bg-green-50 text-green-600',
    icon: 'M4 7h16M4 12h10M4 17h7',
  },
  {
    title: 'Professor Frowns’ letter',
    body: 'An editorial letter, section scores, and the reasons a desk editor may stop reading.',
    tone: 'bg-lav-bg text-primary-700',
    icon: 'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 8h8M8 12h8M8 16h5',
  },
  {
    title: 'Journal fit',
    body: 'Your venue is looked up on OpenAlex. Recent papers and a fit paragraph tell you whether the manuscript belongs there, or somewhere else.',
    tone: 'bg-amber-50 text-amber-600',
    icon: 'M12 3 2 8l10 5 10-5-10-5ZM6 10.5V16c0 1.5 3 3 6 3s6-1.5 6-3v-5.5',
  },
]

const STEPS = [
  {
    n: '01',
    title: 'Upload the manuscript',
    body: 'PDF or Word (.docx). Name the target journal. You can keep an editable copy for 24 hours to apply changes; untick it to keep none.',
  },
  {
    n: '02',
    title: 'References & venue are checked',
    body: 'Citations go to CrossRef (arXiv fallback); the journal goes to OpenAlex. Both run together, so you aren’t waiting twice.',
  },
  {
    n: '03',
    title: 'Read the desk review',
    body: 'Mood, score, the editor’s letter, section notes, rejection reasons, novelty and journal fit, in one report you can print.',
  },
]

const REPORT = [
  'Editorial mood and a 0–100 score',
  'The oracle letter: what the editor would write',
  'Section scores with an issue and a fix (or strength & weakness)',
  'Desk-reject / major / minor reasons',
  'Novelty assessment against the venue',
  'Citation table: verified, ghost, unverified',
  'Journal match and recent papers from that source',
]

interface Tool {
  to: string
  name: string
  headline: string
  summary: string
  points: string[]
  action: string
  art: ReactElement
}

const TOOLS: Tool[] = [
  {
    to: '/calibrate',
    name: 'Voice Calibrator',
    headline: 'Match the journal’s voice.',
    summary: 'Rewrite a draft section in the style of your target journal, without touching the science.',
    points: [
      'Choose how far to go: Polish, Rewrite or Restructure',
      'Formulas, citations and statistics are protected, and checked after the rewrite',
      'Missing content in a reviewed section is marked [AUTHOR TO ADD: …], not invented',
    ],
    action: 'Calibrate a draft',
    art: <CalibratorArt />,
  },
  {
    to: '/heatmap',
    name: 'Writing Signals Heatmap',
    headline: 'See where your writing reads as formulaic.',
    summary: 'A map of stock phrases, repeated structures and flat rhythm, so you can revise the flagged passages yourself.',
    points: [
      'Sentence-by-sentence highlights, each with its reason',
      'Looks at stock phrases, repeated openings and transitions, and sentence rhythm',
      'Describes style only: it cannot tell who or what wrote a text',
    ],
    action: 'Scan a draft',
    art: <HeatmapArt />,
  },
  {
    to: '/forge',
    name: 'Abstract Forge',
    headline: 'Forge an abstract that gets read.',
    summary: 'Three versions of your abstract from your own draft: for search, for clarity, and for a broad audience.',
    points: [
      'Each version is checked against your draft for changes of meaning',
      'Set the journal’s word limit',
      'Numbers, units and citations in your draft are protected',
    ],
    action: 'Forge an abstract',
    art: <ForgeArt />,
  },
  {
    to: '/rebuttal',
    name: 'Rebuttal Writer',
    headline: 'Answer reviewers without losing your cool.',
    summary: 'Paste the reviewer comments and draft point-by-point responses that are firm and respectful, ready to adapt.',
    points: [
      'One drafted response per comment',
      'Each reply comes with the change it proposes for the manuscript',
      'Add your results as context, so the replies can cite them',
    ],
    action: 'Draft a rebuttal',
    art: <RebuttalArt />,
  },
  {
    to: '/authors',
    name: 'Author Analysis',
    headline: 'Know the record behind the byline.',
    summary: 'Enter each author’s ORCID to see their publication record, and the whole team’s together.',
    points: [
      'Papers, citations, h-index and i10-index',
      'Papers and citations by year, types of paper and top journals',
      'A combined view of the whole team, with shared papers counted once',
      'A warning when the name you typed does not match the ORCID record',
      'Public ORCID and OpenAlex records. It does not use up your plan’s limit',
    ],
    action: 'Analyse authors',
    art: <AuthorArt />,
  },
]

const FAQ = [
  { q: 'Do I need an account?', a: 'Yes. Sign in before you upload a paper.' },
  {
    q: 'Is the manuscript kept?',
    a: 'An editable copy is kept for 24 hours if you leave that option on. A short record of each review (such as file name, journal, scores and main issues) is kept for 180 days. Text from the paper may also be cached on the server while reviews are processed.',
  },
  {
    q: 'What files work?',
    a: 'Academic PDFs or Word (.docx) files up to 10 MB. Unusual layouts can miss a heading or a reference. Old .doc files need to be saved as .docx first.',
  },
  {
    q: 'Is this a peer review?',
    a: 'No. It is a pre-submission desk review: citation integrity, substance, and venue fit. It does not replace colleagues or the journal.',
  },
]

const SECTION = 'mx-auto max-w-wrap px-4 sm:px-6'
/** Leaves room for the navigation bar when a link jumps to a section. */
const ANCHOR = 'scroll-mt-32 xl:scroll-mt-20'

export default function Landing(): ReactElement {
  const location = useLocation()

  // "See how it works", and links that arrive with a #section, from here or from another page.
  useEffect(() => {
    if (!location.hash) return
    document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'smooth' })
  }, [location.hash, location.key])

  return (
    <div className="overflow-x-clip pt-8">
      <Hero />

      <section className={`${SECTION} py-14`} aria-labelledby="gives-title">
        <Heading eyebrow="The desk review" id="gives-title" title="What the desk review gives you" />
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {GIVES.map((item, index) => (
            <Reveal key={item.title} after={index * 0.14} className="h-full">
              <div className="card lp-lift h-full p-6">
                <span className={`grid h-11 w-11 place-items-center rounded-xl ${item.tone}`}>
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d={item.icon} />
                  </svg>
                </span>
                <h3 className="mt-4 text-base font-bold">{item.title}</h3>
                <p className="mt-1.5 text-sm leading-6 text-gray-600">{item.body}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      <section id="how-it-works" className={`${ANCHOR} border-y border-gray-200 bg-white py-16`} aria-labelledby="how-title">
        <div className={SECTION}>
          <Heading
            eyebrow="How it works"
            id="how-title"
            title="One request. One desk review."
            text="Your file is read, every reference is checked, the journal is looked up, and then the review is written. Stay on the page until the letter is ready."
          />
          <Reveal className="relative mt-10">
            {/* the line that joins the three steps */}
            <span className="absolute left-[16%] right-[16%] top-5 hidden h-0.5 bg-gray-200 md:block" aria-hidden="true">
              <span className="lp-line block h-full bg-brand" />
            </span>
            <ol className="relative grid gap-8 md:grid-cols-3">
              {STEPS.map((step, index) => (
                <li key={step.n} className="text-center">
                  <span
                    className="lp-pop mx-auto grid h-10 w-10 place-items-center rounded-full bg-plum font-mono text-xs font-semibold text-white ring-8 ring-white"
                    style={delay(0.3 + index * 0.75)}
                  >
                    {step.n}
                  </span>
                  <h3 className="mt-4 text-base font-bold">{step.title}</h3>
                  <p className="mx-auto mt-1.5 max-w-xs text-sm leading-6 text-gray-600">{step.body}</p>
                </li>
              ))}
            </ol>
          </Reveal>
        </div>
      </section>

      <section className={`${SECTION} grid gap-8 py-16 md:grid-cols-2`} aria-labelledby="report-title">
        <Reveal>
          <h2 id="report-title" className="font-serif text-[28px] font-semibold">
            What the report includes
          </h2>
          <ul className="mt-5 space-y-3">
            {REPORT.map((line, index) => (
              <li key={line} className="lp-slide flex gap-3 text-[15px]" style={delay(0.2 + index * 0.1)}>
                <span className="mt-[9px] h-[7px] w-[7px] shrink-0 rounded-full bg-coral" aria-hidden="true" />
                {line}
              </li>
            ))}
          </ul>
        </Reveal>
        <Reveal after={0.15} className="self-center">
          <div className="card lp-lift bg-cream p-7">
            <p className="font-mono text-[11px] uppercase tracking-widest text-gray-500">For</p>
            <p className="mt-1.5 text-sm leading-6 text-gray-700">
              Authors about to submit. Supervisors reading a draft. Anyone who’s been desk-rejected for a reason that was
              sitting in the manuscript the whole time.
            </p>
            <p className="mt-5 font-mono text-[11px] uppercase tracking-widest text-gray-500">Not for</p>
            <p className="mt-1.5 text-sm leading-6 text-gray-700">
              Hiding how a paper was written, or replacing a colleague who knows the field. Rejecta doesn’t claim
              undetectable writing and doesn’t issue a journal decision.
            </p>
            <Link to="/app" className="btn btn-plum mt-6">
              Open the desk
            </Link>
          </div>
        </Reveal>
      </section>

      <section id="tools" className={`${ANCHOR} border-t border-gray-200 bg-white py-16`} aria-labelledby="tools-title">
        <div className={SECTION}>
          <Heading
            eyebrow="The toolkit"
            id="tools-title"
            title="Five tools beside the desk review."
            text="Four work on your own text, and you decide what goes into the paper. Author Analysis reads your team’s public record."
          />
          <div className="mt-12 space-y-16 md:space-y-20">
            {TOOLS.map((tool, index) => (
              <Feature key={tool.to} tool={tool} flip={index % 2 === 1} />
            ))}
          </div>
        </div>
      </section>

      <section className="border-t border-gray-200 py-16" aria-labelledby="faq-title">
        <Reveal className="mx-auto max-w-3xl px-4 sm:px-6">
          <h2 id="faq-title" className="text-center font-serif text-[28px] font-semibold">
            Questions
          </h2>
          <div className="mt-7 space-y-3">
            {FAQ.map((item) => (
              <details key={item.q} className="group rounded-xl border border-gray-200 bg-white">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-[15px] font-bold [&::-webkit-details-marker]:hidden">
                  {item.q}
                  <span className="text-xl font-normal text-primary-700 transition-transform group-open:rotate-45" aria-hidden="true">
                    +
                  </span>
                </summary>
                <p className="lp-answer px-5 pb-4 text-sm leading-6 text-gray-600">{item.a}</p>
              </details>
            ))}
          </div>
        </Reveal>
      </section>

      <section className={`${SECTION} pb-8 pt-16`}>
        <Reveal>
          <div className="relative overflow-hidden rounded-3xl bg-plum px-6 py-14 text-center text-white">
            <span className="rj-blob lp-glow -left-10 -top-16 h-56 w-56 bg-primary-700" aria-hidden="true" />
            <span className="rj-blob lp-glow -bottom-20 -right-8 h-60 w-60 bg-coral !opacity-30" style={delay(1.5)} aria-hidden="true" />
            <div className="relative">
              <h2 className="font-serif text-[30px] font-semibold leading-tight sm:text-4xl">
                Find the reasons before the editor does.
              </h2>
              <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-lav">
                Upload your manuscript, name the journal, and read the desk review.
              </p>
              <Link to="/app" className="btn btn-coral mt-7">
                Review my paper →
              </Link>
            </div>
          </div>
        </Reveal>
      </section>
    </div>
  )
}

function Hero(): ReactElement {
  return (
    <section className={`${SECTION} relative pb-10`}>
      <span className="rj-blob lp-glow -left-24 top-0 -z-0 h-72 w-72 bg-lav !opacity-30" aria-hidden="true" />
      <span className="rj-blob lp-glow right-0 top-24 h-64 w-64 bg-coral !opacity-20" style={delay(2)} aria-hidden="true" />
      <div className="relative grid items-center gap-12 py-6 lg:grid-cols-[1.3fr_0.9fr]">
        <div>
          <div className="lp-rise">
            <Eyebrow>Pre-submission desk review</Eyebrow>
          </div>
          <h1 className="mt-4 font-serif text-[40px] font-semibold leading-[1.05] tracking-tight sm:text-[58px]">
            <span className="lp-rise block" style={delay(0.1)}>
              The desk rejection
            </span>
            <span className="lp-rise block" style={delay(0.24)}>
              you never{' '}
              <span className="relative inline-block">
                got.
                <svg className="absolute -bottom-1.5 left-0 w-full" height="10" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
                  <path className="lp-grow-x" style={delay(1)} d="M1 7q26-7 50-3t48-1" fill="none" stroke="#ff785a" strokeWidth="3" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                </svg>
              </span>
            </span>
          </h1>
          <p className="lp-rise mt-6 max-w-[540px] text-[17px] leading-8 text-gray-600" style={delay(0.38)}>
            Grammar tools fix sentences. <b>Rejecta</b> works on <i>why</i> a paper never reaches peer review: ghost
            citations, thin sections, and a venue that doesn’t fit. Upload a manuscript. Read what an editor may reject it
            for, before you submit.
          </p>
          <div className="lp-rise mt-7 flex flex-wrap gap-3" style={delay(0.52)}>
            <Link to="/app" className="btn btn-coral">
              Try it now
            </Link>
            <Link to={{ hash: '#how-it-works' }} className="btn btn-outline">
              See how it works ↓
            </Link>
          </div>
          <p className="lp-rise mt-4 text-xs text-gray-500" style={delay(0.64)}>
            Sign-in required · PDF or Word (.docx) · editable copy is optional
          </p>
        </div>

        <div className="lp-rise relative mx-auto w-full max-w-[440px] py-8" style={delay(0.3)}>
          <div className="lp-float rounded-[22px] border border-gray-200 bg-cream px-6 py-9 text-center shadow-[0_30px_60px_-35px_rgba(50,30,70,0.5)]">
            <FrownsPortrait />
            <p className="mt-3 font-bold">Prof. Aldric Frowns</p>
            <p className="text-xs italic text-gray-500">DPhil (Cantab) · editorial board, retired from patience</p>
          </div>
          {/* what the review looks for */}
          <Chip className="left-0 top-1 sm:-left-5" dot="bg-red-500" after={0}>
            Ghost citations
          </Chip>
          <Chip className="right-0 top-[38%] sm:-right-5" dot="bg-amber-500" after={1.4}>
            Thin sections
          </Chip>
          <Chip className="bottom-1 left-6" dot="bg-primary-700" after={2.8}>
            Venue fit
          </Chip>
        </div>
      </div>
    </section>
  )
}

function Chip({ children, className, dot, after }: { children: ReactNode; className: string; dot: string; after: number }): ReactElement {
  return (
    <span
      className={`lp-float absolute flex items-center gap-2 rounded-full border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold shadow-lg ${className}`}
      style={delay(after)}
    >
      <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
      {children}
    </span>
  )
}

function Heading({ eyebrow, title, text, id }: { eyebrow: string; title: string; text?: string; id: string }): ReactElement {
  return (
    <Reveal className="mx-auto max-w-[640px] text-center">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 id={id} className="mt-2.5 font-serif text-[30px] font-semibold leading-tight sm:text-[34px]">
        {title}
      </h2>
      {text ? <p className="mt-3 text-base leading-7 text-gray-600">{text}</p> : null}
    </Reveal>
  )
}

/** One tool: what it does on one side, an example picture on the other. */
function Feature({ tool, flip = false }: { tool: Tool; flip?: boolean }): ReactElement {
  return (
    <div className="grid items-center gap-8 lg:grid-cols-2 lg:gap-14">
      <Reveal className={`min-w-0 ${flip ? 'lg:order-2' : ''}`}>
        <Eyebrow>{tool.name}</Eyebrow>
        <h3 className="mt-2 font-serif text-[26px] font-semibold leading-tight sm:text-[30px]">{tool.headline}</h3>
        <p className="mt-3 text-base leading-7 text-gray-600">{tool.summary}</p>
        <ul className="mt-4 space-y-2">
          {tool.points.map((point) => (
            <li key={point} className="flex gap-2.5 text-sm">
              <span className="mt-[7px] h-[7px] w-[7px] shrink-0 rounded-full bg-primary-700" aria-hidden="true" />
              {point}
            </li>
          ))}
        </ul>
        <Link to={tool.to} className="btn btn-coral mt-6">
          {tool.action} →
        </Link>
      </Reveal>
      <Reveal after={0.12} className="min-w-0">
        <figure className="card lp-lift rounded-[20px] p-6 shadow-[0_24px_50px_-38px_rgba(50,30,70,0.55)]">
          <figcaption className="mb-4 font-mono text-[11px] uppercase tracking-wider text-gray-500">Example</figcaption>
          {tool.art}
        </figure>
      </Reveal>
    </div>
  )
}
