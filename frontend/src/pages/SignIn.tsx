import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, Eye, EyeOff, Loader2 } from 'lucide-react'
import clsx from 'clsx'
import { Button, Logo, Segmented } from '../components/ui'
import { useSession } from '../lib/session'

export default function SignIn() {
  const nav = useNavigate()
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [email, setEmail] = useState('demo@cutline.dev')
  const [password, setPassword] = useState('demo1234')
  const [name, setName] = useState('')
  const [err, setErr] = useState('')
  const session = useSession()
  const server = !!session.providers
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(email)) { setErr('Enter an email address like name@example.com.'); return }
    setErr(''); setBusy(true)
    if (!server) { setTimeout(() => nav('/projects'), 400); return }
    try { if (mode === 'in') await session.signIn(email, password); else await session.register(name || email.split('@')[0], email, password); nav('/projects') }
    catch (x) { setErr((x as Error).message); setBusy(false) }
  }
  return (
    <div className="relative min-h-full flex flex-col">
      <div aria-hidden className="absolute inset-0 bg-grid opacity-60" />
      <header className="relative flex items-center justify-between px-5 md:px-8 h-14">
        <Link to="/" className="inline-flex items-center gap-1.5 text-[14px] text-fog-400 hover:text-fog-100"><ArrowLeft size={15} />Back</Link>
        <Link to="/"><Logo /></Link>
        <span className="w-[52px]" />
      </header>
      <main className="relative flex-1 grid place-items-center px-5 py-10">
        <div className="w-full max-w-[400px]">
          <div className="rounded-xl border border-ink-700 bg-ink-900 p-6 md:p-8 shadow-lift">
            <h1 className="font-serif text-[34px] leading-none">{mode === 'in' ? 'Sign in to Cutline' : 'Create your account'}</h1>
            <p className="mt-1.5 text-[14px] text-fog-400">{mode === 'in' ? 'Welcome back. Your projects are waiting.' : 'Start editing in under a minute.'}</p>
            <div className="mt-5"><Segmented value={mode} onChange={setMode} options={[{ id: 'in', label: 'Sign in' }, { id: 'up', label: 'Create account' }]} /></div>
            <button onClick={() => { if (server) { setErr('Google sign-in needs OAuth credentials on the server. Use email for now.'); return } setBusy(true); setTimeout(() => nav('/projects'), 400) }} className="mt-5 w-full h-10 rounded-lg border border-ink-600 bg-ink-850 hover:bg-ink-800 flex items-center justify-center gap-2.5 text-[14px] font-medium transition-colors">
              <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
              Continue with Google
            </button>
            <div className="my-5 flex items-center gap-3 text-[12px] text-fog-500"><span className="h-px flex-1 bg-ink-700" />or<span className="h-px flex-1 bg-ink-700" /></div>
            <form onSubmit={submit} className="grid gap-4" noValidate>
              {mode === 'up' && <label className="grid gap-1.5 text-[13px] font-medium text-fog-300">Name<input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" /></label>}
              <label className="grid gap-1.5 text-[13px] font-medium text-fog-300">Email<input className={clsx('input', err && 'border-coral-500')} value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="email" /></label>
              <label className="grid gap-1.5 text-[13px] font-medium text-fog-300">Password
                <span className="relative"><input className="input pr-10" type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} />
                  <button type="button" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(s => !s)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fog-400 hover:text-fog-100">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button></span>
              </label>
              {err && <p role="alert" className="text-[13px] text-coral-400 -mt-1">{err}</p>}
              <Button type="submit" variant="agent" className="mt-1 h-10" disabled={busy}>{busy ? <Loader2 size={16} className="animate-spin" /> : mode === 'in' ? 'Sign in' : 'Create account'}</Button>
            </form>
          </div>
          <p className="mt-4 text-center text-[12.5px] text-fog-500">{server ? 'Demo account: demo@cutline.dev / demo1234' : 'No server running, so you’ll continue in the offline demo.'}</p>
        </div>
      </main>
    </div>
  )
}
