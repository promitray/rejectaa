import type { ReactElement } from 'react'

export default function Footer(): ReactElement {
  return (
    <footer className="mt-8 border-t border-gray-200 bg-white print:hidden">
      <div className="mx-auto max-w-wrap px-4 py-5 text-[12.5px] text-gray-500 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <span>
            <b className="text-plum">Rejecta</b> — part of the ChemLabFlow suite by Scivalon · Research preview
          </span>
          <span>Sign-in required · PDF or Word · editable copy optional</span>
        </div>
        <p className="mt-2">
          Not a peer review, not a journal decision, and not a grammar checker. An editable copy, if you keep one, is
          deleted after 24 hours.
        </p>
      </div>
    </footer>
  )
}
