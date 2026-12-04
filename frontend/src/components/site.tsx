import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Clapperboard, Film, FolderOpen, LogIn, LogOut, Menu, Plus, Settings, WifiOff, X } from 'lucide-react'
import clsx from 'clsx'
import { Button, Logo } from './ui'
import { useSession } from '../lib/session'
import { req } from '../lib/api'

/* ---------------- Marketing nav: a plain sticky bar, no scroll tricks ---------------- */
export function MarketingNav() {
  const nav = useNavigate()
  const loc = useLocation()
  const [open, setOpen] = useState(false)
  const { user, mode } = useSession()
  const isAuthed = mode === 'online' && !!user

  const goSection = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault(); setOpen(false)
    if (loc.pathname === '/') document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })
    else nav('/', { state: { to: id } })
  }
  const links: [string, string, boolean][] = [['Features', 'features', true], ['How it works', 'how', true], ['Pricing', '/pricing', false]]
  return (
    <header className="sticky top-0 z-50 border-b border-ink-700/70 bg-ink-950/80 backdrop-blur-md" style={{ paddingTop: 'env(safe-area-inset-top,0px)' }}>
      <div className="mx-auto max-w-[1160px] flex items-center justify-between px-5 md:px-8 h-14">
        <div className="flex items-center gap-8">
          <Link to="/" aria-label="Cutline home"><Logo /></Link>
          <nav className="hidden md:flex items-center gap-1">
            {links.map(([l, h, section]) => section
              ? <a key={l} href={'#/'} onClick={goSection(h)} className="px-3 py-1.5 rounded-md text-[14px] text-fog-300 hover:text-fog-100 transition-colors">{l}</a>
              : <NavLink key={l} to={h} className={({ isActive }) => clsx('px-3 py-1.5 rounded-md text-[14px] transition-colors', isActive ? 'text-fog-100' : 'text-fog-300 hover:text-fog-100')}>{l}</NavLink>)}
          </nav>
        </div>
        <div className="hidden md:flex items-center gap-2">
          {isAuthed
            ? <Button size="sm" variant="agent" onClick={() => nav('/projects')}>Go to projects</Button>
            : <>
                <Button size="sm" variant="ghost" onClick={() => nav('/signin')}>Sign in</Button>
                <Button size="sm" variant="agent" onClick={() => nav('/editor')}>Try the editor</Button>
              </>}
        </div>
        <button className="md:hidden w-9 h-9 grid place-items-center rounded-md hover:bg-ink-800" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(o => !o)}>{open ? <X size={20} /> : <Menu size={20} />}</button>
      </div>
      {open && (
        <div className="md:hidden border-t border-ink-700 px-5 py-3 grid gap-1">
          {links.map(([l, h, section]) => section
            ? <a key={l} href="#/" onClick={goSection(h)} className="px-2 py-2.5 rounded-md text-[15px] text-fog-200 hover:bg-ink-800">{l}</a>
            : <Link key={l} to={h} onClick={() => setOpen(false)} className="px-2 py-2.5 rounded-md text-[15px] text-fog-200 hover:bg-ink-800">{l}</Link>)}
          <div className="flex gap-2 mt-2">
            {isAuthed
              ? <Button className="flex-1" variant="agent" onClick={() => nav('/projects')}>Go to projects</Button>
              : <>
                  <Button className="flex-1" onClick={() => nav('/signin')}>Sign in</Button>
                  <Button className="flex-1" variant="agent" onClick={() => nav('/editor')}>Try the editor</Button>
                </>}
          </div>
        </div>
      )}
    </header>
  )
}

export function MarketingFooter() {
  const user = useSession(s => s.user)
  const cols: [string, [string, string][]][] = [
    ['Product', [['Editor', '/editor'], ['Pricing', '/pricing'], ['Upload', '/upload']]],
    ['Account', [[user ? 'Projects' : 'Sign in', user ? '/projects' : '/signin'], ['Exports', '/exports'], ['Settings', '/settings']]],
    ['Examples', [['Shared review link', '/share/short-8'], ['Demo project', '/editor']]],
  ]
  return (
    <footer className="border-t border-ink-700">
      <div className="max-w-[1160px] mx-auto px-5 md:px-8 py-14 grid gap-10 md:grid-cols-[1.5fr_1fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="mt-3 text-[14px] text-fog-400 max-w-[34ch] leading-relaxed">The video editor where AI suggests the cuts and you approve each one.</p>
        </div>
        {cols.map(([h, ls]) => (
          <div key={h}>
            <div className="text-[13px] font-medium text-fog-200">{h}</div>
            <ul className="mt-3 grid gap-2">{ls.map(([l, to]) => <li key={l}><Link to={to} className="text-[14px] text-fog-400 hover:text-fog-100 transition-colors">{l}</Link></li>)}</ul>
          </div>
        ))}
      </div>
      <div className="max-w-[1160px] mx-auto px-5 md:px-8 py-6 flex flex-wrap justify-between gap-3 text-[13px] text-fog-500 border-t border-ink-800">
        <span>© {new Date().getFullYear()} Cutline</span>
        <span>Runs on FFmpeg, Whisper and free-tier or local AI models.</span>
      </div>
    </footer>
  )
}

export function MarketingLayout({ children }: { children: ReactNode }) {
  const loc = useLocation()
  useEffect(() => {
    const to = (loc.state as { to?: string } | null)?.to
    if (to) requestAnimationFrame(() => document.getElementById(to)?.scrollIntoView())
    else window.scrollTo(0, 0)
  }, [loc])
  return (<div className="min-h-full flex flex-col"><MarketingNav /><div className="flex-1">{children}</div><MarketingFooter /></div>)
}

/* ---------------- App shell (projects, exports, settings) ---------------- */
const NAV = [
  { to: '/projects', label: 'Projects', icon: FolderOpen },
  { to: '/exports', label: 'Exports', icon: Film },
  { to: '/settings', label: 'Settings', icon: Settings },
]
export function AppShell({ children, title, actions }: { children: ReactNode; title: string; actions?: ReactNode }) {
  const nav = useNavigate()
  const { user, mode, signOut } = useSession()
  const name = user?.name || user?.email?.split('@')[0] || 'Demo creator'
  useEffect(() => { window.scrollTo(0, 0) }, [])
  return (
    <div className="min-h-full md:grid md:grid-cols-[232px_1fr]">
      <aside className="hidden md:flex flex-col sticky top-0 h-screen border-r border-ink-700 bg-ink-900 px-3 py-4">
        <Link to="/" className="px-2 h-8 flex items-center"><Logo /></Link>
        <Button variant="agent" size="sm" className="mt-5 w-full" icon={<Plus size={15} />} onClick={() => nav('/upload')}>New project</Button>
        <nav className="mt-4 grid gap-0.5">
          {NAV.map(n => (
            <NavLink key={n.to} to={n.to} className={({ isActive }) => clsx('flex items-center gap-2.5 px-2.5 h-9 rounded-md text-[14px] transition-colors', isActive ? 'bg-ink-750 text-fog-100' : 'text-fog-400 hover:text-fog-100 hover:bg-ink-800')}>
              <n.icon size={16} />{n.label}
            </NavLink>
          ))}
          <NavLink to="/editor" className="flex items-center gap-2.5 px-2.5 h-9 rounded-md text-[14px] text-fog-400 hover:text-fog-100 hover:bg-ink-800 transition-colors"><Clapperboard size={16} />Demo editor</NavLink>
        </nav>
        <div className="mt-auto">
          <UsageBox />
          <div className="mt-3 flex items-center gap-2.5 px-1.5 py-2 rounded-md">
            <span className="w-8 h-8 shrink-0 rounded-full bg-ink-700 grid place-items-center text-[13px] font-semibold text-fog-200">{name[0]?.toUpperCase()}</span>
            <div className="min-w-0 flex-1"><div className="text-[13px] font-medium truncate">{name}</div><div className="text-[12px] text-fog-500 truncate">{mode === 'online' ? user?.email : mode === 'checking' ? 'Connecting…' : 'Offline demo'}</div></div>
            <button aria-label={mode === 'online' ? 'Sign out' : 'Sign in'} title={mode === 'online' ? 'Sign out' : 'Sign in'} onClick={() => { if (mode === 'online') signOut(); nav('/signin') }} className="w-7 h-7 grid place-items-center rounded-md text-fog-400 hover:text-fog-100 hover:bg-ink-800">{mode === 'online' ? <LogOut size={15} /> : <LogIn size={15} />}</button>
          </div>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center gap-3 px-5 md:px-8 h-14 border-b border-ink-700 bg-ink-950/85 backdrop-blur-md">
          <Link to="/" className="md:hidden"><Logo label={false} /></Link>
          <h1 className="text-[16px] font-semibold">{title}</h1>
          <div className="ml-auto flex items-center gap-2">{actions}</div>
        </header>
        <nav className="md:hidden flex gap-1 px-4 py-2 border-b border-ink-700 overflow-x-auto">
          {NAV.map(n => <NavLink key={n.to} to={n.to} className={({ isActive }) => clsx('flex items-center gap-2 px-3 h-8 rounded-md text-[13px] whitespace-nowrap', isActive ? 'bg-ink-750 text-fog-100' : 'text-fog-400')}><n.icon size={14} />{n.label}</NavLink>)}
          <NavLink to="/editor" className="flex items-center gap-2 px-3 h-8 rounded-md text-[13px] text-fog-400 whitespace-nowrap"><Clapperboard size={14} />Editor</NavLink>
        </nav>
        <ModeBanner />
        <main className="px-5 md:px-8 py-8 max-w-[1200px]">{children}</main>
      </div>
    </div>
  )
}

const fmtDur = (ms: number) => ms >= 3600000 ? `${(ms / 3600000).toFixed(1)} h` : `${Math.round(ms / 60000)} min`
let usageCache: { at: number; v: { indexedMs: number; renderedMs: number } } | null = null
/** Real numbers from the server for the last 30 days; nothing at all in demo mode. */
function UsageBox() {
  const mode = useSession(s => s.mode)
  const [u, setU] = useState(usageCache?.v ?? null)
  useEffect(() => {
    if (mode !== 'online') return
    if (usageCache && Date.now() - usageCache.at < 30000) return
    req('GET', '/me/usage').then(v => { usageCache = { at: Date.now(), v }; setU(v) }).catch(() => {})
  }, [mode])
  if (mode !== 'online' || !u) return null
  return (
    <Link to="/settings" className="block rounded-lg border border-ink-700 hover:border-ink-600 transition-colors p-3 text-[12px]">
      <div className="text-fog-500">Last 30 days</div>
      <div className="mt-1.5 flex justify-between"><span className="text-fog-400">Indexed</span><span className="font-medium">{fmtDur(u.indexedMs)}</span></div>
      <div className="mt-0.5 flex justify-between"><span className="text-fog-400">Rendered</span><span className="font-medium">{fmtDur(u.renderedMs)}</span></div>
    </Link>
  )
}
/** Says plainly whether you're looking at the in-browser demo, and how to get out of it. */
function ModeBanner() {
  const { mode, serverUp } = useSession(); const nav = useNavigate()
  if (mode === 'checking' || mode === 'online') return null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 md:px-8 py-2 text-[13px] border-b border-ink-700 bg-ink-900 text-fog-300" role="status">
      {serverUp ? <LogIn size={14} className="shrink-0 text-accent-300" /> : <WifiOff size={14} className="shrink-0 text-fog-400" />}
      <span className="flex-1 min-w-[220px]">{serverUp ? 'You’re viewing the demo. Sign in to upload and edit your own videos.' : 'Offline demo with sample data. Start the backend to upload your own videos.'}</span>
      {serverUp ? <Button size="sm" variant="secondary" onClick={() => nav('/signin')}>Sign in</Button> : <Button size="sm" variant="ghost" onClick={() => location.reload()}>Retry</Button>}
    </div>
  )
}
