import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import Footer from './Footer'

const TOOLS = [
  { to: '/app', label: 'Desk' },
  { to: '/calibrate', label: 'Voice Calibrator' },
  { to: '/heatmap', label: 'Writing Signals' },
  { to: '/forge', label: 'Abstract Forge' },
  { to: '/rebuttal', label: 'Rebuttal Writer' },
]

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
        className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-600 text-sm font-medium text-white"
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
  return (
    <div className="flex min-h-screen flex-col bg-gray-50 text-gray-900">
      <header className="border-b border-gray-200 bg-white print:hidden">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <span className="h-2 w-2 rounded-full bg-brand" aria-hidden="true" />
            Rejecta
          </Link>
          {/* below lg the tools take their own row and scroll sideways, so every tool stays reachable */}
          <nav className="order-last flex w-full items-center gap-1 overflow-x-auto lg:order-none lg:ml-auto lg:w-auto">
            <Link to="/#how-it-works" className="mr-3 hidden text-sm text-gray-600 hover:text-gray-900 md:inline">
              How it works
            </Link>
            {TOOLS.map((tool) => (
              <NavLink
                key={tool.to}
                to={tool.to}
                className={({ isActive }) =>
                  `shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    isActive ? 'bg-primary-100 text-primary-700' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900'
                  }`
                }
              >
                {tool.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto lg:ml-0">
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
