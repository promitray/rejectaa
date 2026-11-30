import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import Footer from './Footer'

function UserMenu(): ReactElement {
  const { status, me, logout } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onClick = (event: MouseEvent): void => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [])

  if (status === 'loading' || (status === 'signedIn' && !me)) {
    return <span className="h-8 w-8" aria-hidden="true" />
  }
  if (status !== 'signedIn' || !me) {
    return (
      <div className="flex items-center gap-3">
        <Link to="/login" className="text-sm text-gray-600 hover:text-gray-900">
          Sign in
        </Link>
        <Link to="/signup" className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-700">
          Sign up
        </Link>
      </div>
    )
  }

  const initial = (me.full_name || me.email).charAt(0).toUpperCase()
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="grid h-[34px] w-[34px] place-items-center rounded-full bg-plum text-[13px] font-bold text-white"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
      >
        {initial}
      </button>
      {open ? (
        <div className="absolute right-0 z-40 mt-2 w-56 rounded-xl border border-gray-200 bg-white py-1 text-sm shadow-lg" role="menu">
          <div className="border-b border-gray-100 px-3 py-2">
            <p className="truncate font-medium text-gray-900">{me.full_name || me.email}</p>
            <p className="truncate text-xs text-gray-500">{me.plan?.name} plan</p>
          </div>
          <Link to="/account" onClick={() => setOpen(false)} className="block px-3 py-2 text-gray-700 hover:bg-gray-50" role="menuitem">
            Account & usage
          </Link>
          {me.role === 'admin' ? (
            <Link to="/admin" onClick={() => setOpen(false)} className="block px-3 py-2 text-gray-700 hover:bg-gray-50" role="menuitem">
              Admin
            </Link>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="block w-full px-3 py-2 text-left text-gray-700 hover:bg-gray-50"
            onClick={() => {
              setOpen(false)
              void logout().then(() => navigate('/'))
            }}
          >
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  )
}

export default function Layout(): ReactElement {
  const { me, status } = useAuth()
  const { pathname, hash } = useLocation()
  const navigationType = useNavigationType()

  // A new page starts at its top, wherever the previous one was scrolled to. Back and #section links are left alone.
  useEffect(() => {
    if (navigationType !== 'POP' && !hash) window.scrollTo({ top: 0, behavior: 'instant' })
    // only a change of page, not of its #section
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])

  return (
    <div className="flex min-h-screen flex-col bg-paper text-gray-900">
      <header className="sticky top-0 z-40 border-b border-gray-200 bg-white print:hidden">
        <div className="mx-auto flex min-h-[60px] max-w-wrap flex-wrap items-center gap-x-5 gap-y-1 px-4 py-2 sm:px-6">
          <Link to="/" className="flex items-center gap-2 text-plum">
            <span className="h-[9px] w-[9px] rounded-full bg-coral" aria-hidden="true" />
            <span className="text-[19px] font-extrabold leading-tight tracking-tight">
              Rejecta
              <small className="block text-[9.5px] font-semibold tracking-wide text-gray-500">by ChemLabFlow · Scivalon</small>
            </span>
          </Link>
          <div className="ml-auto flex items-center gap-3.5">
            {/* the way back to the upload form and the tool cards */}
            {status === 'signedIn' && pathname !== '/app' ? (
              <Link to="/app" className="whitespace-nowrap rounded-[9px] px-[11px] py-2 text-[13.5px] font-semibold text-primary-700 hover:bg-lav-bg">
                {pathname === '/' ? 'Open Desk →' : '← Desk'}
              </Link>
            ) : null}
            {me?.plan ? <span className="hidden text-xs font-semibold text-gray-500 sm:inline">{me.plan.name} plan</span> : null}
            <UserMenu />
          </div>
        </div>
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
      <Footer />
    </div>
  )
}
