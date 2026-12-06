import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  Activity,
  Clapperboard,
  Film,
  FolderOpen,
  LogIn,
  LogOut,
  Menu,
  Plus,
  Settings,
  WifiOff,
  X,
} from 'lucide-react'
import clsx from 'clsx'
import { Button, Logo } from './ui'
import { useSession } from '../lib/session'
import { req } from '../lib/api'
import { scrollToId, useSmoothScroll } from './fx/motion'
import Cursor from './fx/Cursor'

/* ---------------- Marketing nav: sticky, paper-coloured, one hairline once you scroll ---------------- */
export function MarketingNav() {
  const nav = useNavigate()
  const loc = useLocation()
  const [open, setOpen] = useState(false)
  const { user, mode } = useSession()
  const isAuthed = mode === 'online' && !!user
  const [solid, setSolid] = useState(false)
  useEffect(() => {
    const f = () => setSolid(window.scrollY > 8)
    f()
    window.addEventListener('scroll', f, { passive: true })
    return () => window.removeEventListener('scroll', f)
  }, [])
  const goSection = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault()
    setOpen(false)
    if (loc.pathname === '/') scrollToId(id)
    else nav('/', { state: { to: id } })
  }
  const links: [string, string, boolean][] = [
    ['How it works', 'how', true],
    ['Features', 'features', true],
    ['Pricing', '/pricing', false],
  ]
  return (
    <header
      className={clsx(
        'fixed top-0 inset-x-0 z-50 border-b transition-colors duration-500',
        solid || open
          ? 'border-ink-700/70 bg-ink-950/80 backdrop-blur-md'
          : 'border-transparent bg-transparent',
      )}
      style={{ paddingTop: 'env(safe-area-inset-top,0px)' }}
    >
      <div className="mx-auto max-w-[1240px] flex items-center justify-between px-5 md:px-10 h-16">
        <div className="flex items-center gap-10">
          <Link to="/" aria-label="Cutline home">
            <Logo />
          </Link>
          <nav className="hidden md:flex items-center gap-6">
            {links.map(([l, h, section]) =>
              section ? (
                <a
                  key={l}
                  href={'#/'}
                  onClick={goSection(h)}
                  className="text-[14px] text-fog-300 hover:text-fog-100 transition-colors"
                >
                  {l}
                </a>
              ) : (
                <NavLink
                  key={l}
                  to={h}
                  className={({ isActive }) =>
                    clsx(
                      'text-[14px] transition-colors',
                      isActive
                        ? 'text-fog-100 underline underline-offset-[6px] decoration-1'
                        : 'text-fog-300 hover:text-fog-100',
                    )
                  }
                >
                  {l}
                </NavLink>
              ),
            )}
          </nav>
        </div>
        <div className="hidden md:flex items-center gap-5">
          {isAuthed ? (
            <Button size="sm" variant="primary" onClick={() => nav('/projects')}>
              Your projects
            </Button>
          ) : (
            <>
              <Link to="/signin" className="text-[14px] text-fog-300 hover:text-fog-100">
                Sign in
              </Link>
              <Button size="sm" variant="primary" onClick={() => nav('/editor')}>
                Open the editor
              </Button>
            </>
          )}
        </div>
        <button
          className="md:hidden w-9 h-9 grid place-items-center rounded-md hover:bg-ink-800"
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen(o => !o)}
        >
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>
      {open && (
        <div className="md:hidden border-t border-ink-700 px-5 py-3 grid gap-1">
          {links.map(([l, h, section]) =>
            section ? (
              <a key={l} href="#/" onClick={goSection(h)} className="py-2.5 text-[16px] text-fog-200">
                {l}
              </a>
            ) : (
              <Link key={l} to={h} onClick={() => setOpen(false)} className="py-2.5 text-[16px] text-fog-200">
                {l}
              </Link>
            ),
          )}
          <div className="flex gap-2 mt-2">
            {isAuthed ? (
              <Button className="flex-1" variant="primary" onClick={() => nav('/projects')}>
                Your projects
              </Button>
            ) : (
              <>
                <Button className="flex-1" onClick={() => nav('/signin')}>
                  Sign in
                </Button>
                <Button className="flex-1" variant="primary" onClick={() => nav('/editor')}>
                  Open the editor
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  )
}

export function MarketingFooter() {
  const user = useSession(s => s.user)
  const cols: [string, [string, string][]][] = [
    [
      'Product',
      [
        ['Editor', '/editor'],
        ['Pricing', '/pricing'],
        ['Upload', '/upload'],
      ],
    ],
    [
      'Account',
      [
        [user ? 'Projects' : 'Sign in', user ? '/projects' : '/signin'],
        ['Exports', '/exports'],
        ['Settings', '/settings'],
      ],
    ],
    [
      'Examples',
      [
        ['Shared review link', '/share/short-8'],
        ['Demo project', '/editor'],
      ],
    ],
  ]
  return (
    <footer className="bg-ink-950">
      <div className="max-w-[1240px] mx-auto px-5 md:px-10">
        <div className="border-t border-fog-100 pt-10 pb-14 grid gap-10 md:grid-cols-[2fr_1fr_1fr_1fr]">
          <div>
            <Logo />
            <p className="mt-4 text-[14px] text-fog-400 max-w-[34ch] leading-relaxed">
              A video editor where the AI marks up your recording and you decide what gets cut.
            </p>
          </div>
          {cols.map(([h, ls]) => (
            <div key={h}>
              <div className="eyebrow">{h}</div>
              <ul className="mt-4 grid gap-2.5">
                {ls.map(([l, to]) => (
                  <li key={l}>
                    <Link
                      to={to}
                      className="text-[14px] text-fog-200 hover:text-accent-400 transition-colors"
                    >
                      {l}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="py-6 flex flex-wrap justify-between gap-3 text-[12.5px] text-fog-500 border-t border-ink-700">
          <span>© {new Date().getFullYear()} Cutline</span>
          <span>Built on FFmpeg, Whisper and free or local models.</span>
        </div>
      </div>
    </footer>
  )
}

export function MarketingLayout({ children, overlay = false }: { children: ReactNode; overlay?: boolean }) {
  const loc = useLocation()
  useSmoothScroll()
  useEffect(() => {
    const to = (loc.state as { to?: string } | null)?.to
    if (to) setTimeout(() => scrollToId(to), 600)
    else window.scrollTo(0, 0)
  }, [loc])
  return (
    <div className="min-h-full flex flex-col">
      <Cursor />
      <MarketingNav />
      <div className={overlay ? 'flex-1' : 'flex-1 pt-16'}>{children}</div>
      <MarketingFooter />
    </div>
  )
}

/* ---------------- App shell (projects, exports, settings) ---------------- */
const NAV = [
  { to: '/projects', label: 'Projects', icon: FolderOpen },
  { to: '/exports', label: 'Exports', icon: Film },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/status', label: 'System status', icon: Activity },
]
export function AppShell({
  children,
  title,
  actions,
}: {
  children: ReactNode
  title: string
  actions?: ReactNode
}) {
  const nav = useNavigate()
  const { user, mode, signOut } = useSession()
  const name = user?.name || user?.email?.split('@')[0] || 'Demo creator'
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])
  return (
    <div className="min-h-full md:grid md:grid-cols-[232px_1fr]">
      <aside className="hidden md:flex flex-col sticky top-0 h-screen border-r border-ink-700 bg-ink-900 px-3 py-4">
        <Link to="/" className="px-2 h-8 flex items-center">
          <Logo />
        </Link>
        <Button
          variant="primary"
          size="sm"
          className="mt-5 w-full"
          icon={<Plus size={15} />}
          onClick={() => nav('/upload')}
        >
          New project
        </Button>
        <nav className="mt-4 grid gap-0.5">
          {NAV.map(n => (
            <NavLink
              key={n.to}
              to={n.to}
              className={({ isActive }) =>
                clsx(
                  'flex items-center gap-2.5 px-2.5 h-9 rounded-md text-[14px] transition-colors',
                  isActive
                    ? 'bg-ink-800 text-fog-100 font-medium'
                    : 'text-fog-400 hover:text-fog-100 hover:bg-ink-800',
                )
              }
            >
              <n.icon size={16} />
              {n.label}
            </NavLink>
          ))}
          <NavLink
            to="/editor"
            className="flex items-center gap-2.5 px-2.5 h-9 rounded-md text-[14px] text-fog-400 hover:text-fog-100 hover:bg-ink-800 transition-colors"
          >
            <Clapperboard size={16} />
            Demo editor
          </NavLink>
        </nav>
        <div className="mt-auto">
          <UsageBox />
          <div className="mt-3 flex items-center gap-2.5 px-1.5 py-2 rounded-md">
            <span className="w-8 h-8 shrink-0 rounded-full bg-ink-700 grid place-items-center text-[13px] font-semibold text-fog-200">
              {name[0]?.toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium truncate">{name}</div>
              <div className="text-[12px] text-fog-500 truncate">
                {mode === 'online' ? user?.email : mode === 'checking' ? 'Connecting…' : 'Offline demo'}
              </div>
            </div>
            <button
              aria-label={mode === 'online' ? 'Sign out' : 'Sign in'}
              title={mode === 'online' ? 'Sign out' : 'Sign in'}
              onClick={() => {
                if (mode === 'online') signOut()
                nav('/signin')
              }}
              className="w-7 h-7 grid place-items-center rounded-md text-fog-400 hover:text-fog-100 hover:bg-ink-800"
            >
              {mode === 'online' ? <LogOut size={15} /> : <LogIn size={15} />}
            </button>
          </div>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center gap-3 px-5 md:px-8 h-14 border-b border-ink-700 bg-ink-950">
          <Link to="/" className="md:hidden">
            <Logo label={false} />
          </Link>
          <h1 className="font-serif text-[24px] leading-none">{title}</h1>
          <div className="ml-auto flex items-center gap-2">{actions}</div>
        </header>
        <nav className="md:hidden flex gap-1 px-4 py-2 border-b border-ink-700 overflow-x-auto">
          {NAV.map(n => (
            <NavLink
              key={n.to}
              to={n.to}
              className={({ isActive }) =>
                clsx(
                  'flex items-center gap-2 px-3 h-8 rounded-md text-[13px] whitespace-nowrap',
                  isActive ? 'bg-ink-800 text-fog-100' : 'text-fog-400',
                )
              }
            >
              <n.icon size={14} />
              {n.label}
            </NavLink>
          ))}
          <NavLink
            to="/editor"
            className="flex items-center gap-2 px-3 h-8 rounded-md text-[13px] text-fog-400 whitespace-nowrap"
          >
            <Clapperboard size={14} />
            Editor
          </NavLink>
        </nav>
        <ModeBanner />
        <main className="px-5 md:px-8 py-8 max-w-[1200px]">{children}</main>
      </div>
    </div>
  )
}

const fmtDur = (ms: number) =>
  ms >= 3600000 ? `${(ms / 3600000).toFixed(1)} h` : `${Math.round(ms / 60000)} min`
let usageCache: { at: number; v: { indexedMs: number; renderedMs: number } } | null = null
/** Real numbers from the server for the last 30 days; nothing at all in demo mode. */
function UsageBox() {
  const mode = useSession(s => s.mode)
  const [u, setU] = useState(usageCache?.v ?? null)
  useEffect(() => {
    if (mode !== 'online') return
    if (usageCache && Date.now() - usageCache.at < 30000) return
    req('GET', '/me/usage')
      .then(v => {
        usageCache = { at: Date.now(), v }
        setU(v)
      })
      .catch(() => {})
  }, [mode])
  if (mode !== 'online' || !u) return null
  return (
    <Link
      to="/settings"
      className="block rounded-lg border border-ink-700 hover:border-ink-600 transition-colors p-3 text-[12px]"
    >
      <div className="text-fog-500">Last 30 days</div>
      <div className="mt-1.5 flex justify-between">
        <span className="text-fog-400">Indexed</span>
        <span className="font-medium">{fmtDur(u.indexedMs)}</span>
      </div>
      <div className="mt-0.5 flex justify-between">
        <span className="text-fog-400">Rendered</span>
        <span className="font-medium">{fmtDur(u.renderedMs)}</span>
      </div>
    </Link>
  )
}
/** Says plainly whether you're looking at the in-browser demo, and how to get out of it. */
function ModeBanner() {
  const { mode, serverUp } = useSession()
  const nav = useNavigate()
  if (mode === 'checking' || mode === 'online') return null
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 md:px-8 py-2 text-[13px] border-b border-ink-700 bg-ink-900 text-fog-300"
      role="status"
    >
      {serverUp ? (
        <LogIn size={14} className="shrink-0 text-fog-300" />
      ) : (
        <WifiOff size={14} className="shrink-0 text-fog-400" />
      )}
      <span className="flex-1 min-w-[220px]">
        {serverUp
          ? 'You’re viewing the demo. Sign in to upload and edit your own videos.'
          : 'Offline demo with sample data. Start the backend to upload your own videos.'}
      </span>
      {serverUp ? (
        <Button size="sm" variant="secondary" onClick={() => nav('/signin')}>
          Sign in
        </Button>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => location.reload()}>
          Retry
        </Button>
      )}
    </div>
  )
}
