import type { FormEvent, ReactElement } from 'react'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { submitPaper } from '../api'
import { ToolHeader } from '../components/design'
import ToolCards from '../components/ToolCards'
import { useRejectaStore } from '../store'
import type { ArticleType, Mode } from '../types'

const MAX_FILE_BYTES = 10_485_760
const JOURNAL_SUGGESTIONS = [
  { label: 'JACS', value: 'JACS' },
  { label: 'Angew. Chem.', value: 'Angew. Chem. Int. Ed.' },
  { label: 'Nature Chemistry', value: 'Nature Chemistry' },
  { label: 'Nature Energy', value: 'Nature Energy' },
  { label: 'Chem. Sci.', value: 'Chem. Sci.' },
]

const ACCEPTED_EXTENSIONS = ['.pdf', '.docx']
const FORMAT_ERROR = 'Upload a PDF or a Word (.docx) file'
const LEGACY_DOC_ERROR = 'Old .doc files are not supported. In Word use Save As .docx and upload that'

function isAccepted(file: File): boolean {
  const name = file.name.toLowerCase()
  return ACCEPTED_EXTENSIONS.some((extension) => name.endsWith(extension))
}

function formatError(file: File): string {
  return file.name.toLowerCase().endsWith('.doc') ? LEGACY_DOC_ERROR : FORMAT_ERROR
}

export default function Upload(): ReactElement {
  const navigate = useNavigate()
  const mode = useRejectaStore((state) => state.mode)
  const setMode = useRejectaStore((state) => state.setMode)
  const loading = useRejectaStore((state) => state.loading)
  const setLoading = useRejectaStore((state) => state.setLoading)
  const setError = useRejectaStore((state) => state.setError)
  const setResult = useRejectaStore((state) => state.setResult)
  const reset = useRejectaStore((state) => state.reset)

  const inputRef = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)

  const [file, setFile] = useState<File | null>(null)
  const [journal, setJournal] = useState('')
  const [articleType, setArticleType] = useState<ArticleType | 'auto'>('auto')
  const [keepCopy, setKeepCopy] = useState(true)
  const [email, setEmail] = useState('')
  const [dragging, setDragging] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const [journalError, setJournalError] = useState<string | null>(null)
  const [emailError, setEmailError] = useState<string | null>(null)
  const [sampleLoading, setSampleLoading] = useState(false)

  function chooseFile(next: File): void {
    if (!isAccepted(next)) {
      setFile(null)
      setFileError(formatError(next))
      return
    }
    if (next.size > MAX_FILE_BYTES) {
      setFile(null)
      setFileError('File too large — maximum 10MB')
      return
    }
    setFile(next)
    setFileError(null)
  }

  async function loadSample(): Promise<void> {
    setSampleLoading(true)
    setFileError(null)
    try {
      const response = await fetch('/sample_readmission.pdf')
      if (!response.ok) {
        throw new Error('Could not load the sample manuscript')
      }
      const blob = await response.blob()
      chooseFile(new File([blob], 'sample_readmission.pdf', { type: 'application/pdf' }))
      setJournal('PLOS ONE')
      setJournalError(null)
    } catch {
      setFileError('Could not load the sample manuscript')
    } finally {
      setSampleLoading(false)
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (submitting.current || loading) {
      return
    }

    const nextFileError = !file
      ? 'Upload a PDF or Word file to continue'
      : !isAccepted(file)
        ? formatError(file)
        : file.size > MAX_FILE_BYTES
          ? 'File too large — maximum 10MB'
          : null
    const nextJournalError = journal.trim() ? null : 'Journal name is required'
    const nextEmailError = email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ? 'Enter a valid email, or leave it blank'
      : null

    setFileError(nextFileError)
    setJournalError(nextJournalError)
    setEmailError(nextEmailError)

    if (nextFileError || nextJournalError || nextEmailError || !file) {
      return
    }

    const selected = file
    const selectedMode: Mode = mode
    submitting.current = true

    const currentMode = useRejectaStore.getState().mode
    reset()
    setMode(currentMode)
    setError(null)
    setLoading(true)

    useRejectaStore.getState().setLastSubmission({
      file: selected, journal: journal.trim(), mode: selectedMode, email: email.trim(), articleType, keepCopy,
    })
    const request = submitPaper(selected, journal.trim(), selectedMode, email.trim(), articleType, keepCopy)
    navigate('/processing')

    request
      .then((data) => {
        setResult(data)
        setLoading(false)
        navigate('/results')
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : 'Analysis failed — please try again'
        setError(message)
        setLoading(false)
      })
      .finally(() => {
        submitting.current = false
      })
  }

  const dropClass = fileError
    ? 'border-red-400 bg-red-50'
    : file
      ? 'border-green-500 bg-green-50'
      : dragging
        ? 'border-primary-600 bg-primary-50'
        : 'border-lav bg-lav-bg'

  return (
    <div className="mx-auto max-w-wrap px-4 pb-14 pt-10 sm:px-6">
      <ToolHeader
        name="Desk review"
        headline="Review your manuscript."
        summary="Upload a PDF or Word file, name the target journal, and read what an editor may reject it for."
      />

      <div className="grid gap-5 lg:grid-cols-[1.35fr_0.85fr]">
        <form onSubmit={handleSubmit} className="card w-full min-w-0 p-[22px]">
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-gray-200 bg-paper p-[5px]">
            {([['a', 'My paper'], ['b', 'Someone else\u2019s paper']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
                className={`rounded-[9px] px-2 py-2.5 text-sm font-semibold transition ${
                  mode === value ? 'bg-plum text-white' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div
            role="button"
            tabIndex={0}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                inputRef.current?.click()
              }
            }}
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              const dropped = event.dataTransfer.files[0]
              if (dropped) {
                chooseFile(dropped)
              }
            }}
            className={`mt-4 cursor-pointer rounded-[14px] border-[1.5px] border-dashed px-4 py-5 text-center ${dropClass}`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              className="hidden"
              onChange={(event) => {
                const chosen = event.target.files?.[0]
                if (chosen) {
                  chooseFile(chosen)
                }
              }}
            />
            {file ? (
              <div className="flex flex-col items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-green-600 text-sm text-white">
                  ✓
                </span>
                <p className="text-sm font-medium text-gray-900">{file.name}</p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-1">
                <span className="mb-1.5 grid h-[46px] w-[46px] place-items-center rounded-xl border border-gray-200 bg-white text-primary-700">
                  <UploadIcon />
                </span>
                <p>
                  Drop your paper here or <b className="text-primary-700">click to upload</b>
                </p>
                <p className="text-xs text-gray-500">PDF or Word (.docx) · max 10 MB</p>
              </div>
            )}
          </div>
          {fileError ? <p className="mt-2 text-sm text-red-600">{fileError}</p> : null}
          <button
            type="button"
            onClick={() => {
              void loadSample()
            }}
            disabled={sampleLoading}
            className="mt-2 w-full text-center text-[12.5px] font-semibold text-primary-700 hover:underline disabled:opacity-60"
          >
            {sampleLoading ? 'Loading sample…' : 'Use the sample manuscript instead →'}
          </button>

          <label className="mt-4 block text-sm font-medium text-gray-800" htmlFor="journal">
            Target journal
          </label>
          <input
            id="journal"
            value={journal}
            onChange={(event) => {
              setJournal(event.target.value)
              setJournalError(null)
            }}
            placeholder="e.g. Nature Energy"
            className="field"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {JOURNAL_SUGGESTIONS.map((chip) => (
              <button
                key={chip.value}
                type="button"
                onClick={() => {
                  setJournal(chip.value)
                  setJournalError(null)
                }}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${
                  journal === chip.value
                    ? 'border-primary-700 bg-lav-bg text-primary-700'
                    : 'border-gray-200 bg-white text-gray-600 hover:border-lav hover:text-primary-700'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
          {journalError ? <p className="mt-2 text-sm text-red-600">{journalError}</p> : null}

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label className="block text-sm font-medium text-gray-800" htmlFor="article-type">
                Article type <span className="font-normal text-gray-500">(optional)</span>
              </label>
              <select
                id="article-type"
                value={articleType}
                onChange={(event) => setArticleType(event.target.value as ArticleType | 'auto')}
                className="field"
              >
                <option value="auto">Detect automatically</option>
                <option value="research_article">Full paper / research article</option>
                <option value="communication">Communication / letter</option>
                <option value="perspective">Perspective</option>
                <option value="review">Review article</option>
                <option value="mini_review">Mini-review</option>
                <option value="editorial">Editorial / foreword</option>
              </select>
              <p className="mt-1 text-xs text-gray-500">
                The type decides which sections are expected, so a short communication is not marked down for sections it does not have.
              </p>
            </div>
            <div className="min-w-0">
              <label className="block text-sm font-medium text-gray-800" htmlFor="email">
                Email <span className="font-normal text-gray-500">(optional)</span>
              </label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value)
                  setEmailError(null)
                }}
                placeholder="you@university.edu"
                className="field"
              />
              {emailError ? <p className="mt-2 text-sm text-red-600">{emailError}</p> : null}
              <p className="mt-1 text-xs text-gray-500">
                Not stored. Leave blank — the report stays on this page.
              </p>
            </div>
          </div>

          <label className="mt-4 flex items-start gap-2.5 rounded-[10px] border border-gray-200 bg-paper px-3.5 py-3 text-sm text-gray-800">
            <input
              type="checkbox"
              checked={keepCopy}
              onChange={(event) => setKeepCopy(event.target.checked)}
              className="mt-0.5 accent-primary-700"
            />
            <span>
              Keep an editable copy for 24 hours
              <span className="block text-xs text-gray-500">
                Lets you apply calibrated sections to your paper and download it as Word. The copy is stored on our
                server and deleted after 24 hours, or earlier if you delete it. Turn this off to keep no editable copy.
              </span>
            </span>
          </label>

          <button
            type="submit"
            disabled={loading}
            className="btn btn-plum mt-4 w-full"
          >
            {loading ? <Spinner /> : null}
            Analyse my paper →
          </button>
          <p className="mt-2.5 text-center text-xs text-gray-500">Uses one paper analysis from your plan</p>
        </form>

        <ToolCards />
      </div>
    </div>
  )
}

function UploadIcon(): ReactElement {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 16V5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M8 8.5 12 4.5 16 8.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 16.5V18a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18v-1.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

function Spinner(): ReactElement {
  return (
    <span
      className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white"
      aria-hidden="true"
    />
  )
}
