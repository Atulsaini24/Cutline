import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeft, ArrowRight, Eye, EyeOff, Loader2, Wand2 } from 'lucide-react'
import clsx from 'clsx'
import { Logo } from '../components/ui'
import { useSession } from '../lib/session'
import { Clip } from './landing/Story'

const ease = [0.22, 1, 0.36, 1] as const
const NOTES = [
  ['Tighten the intro and drop the retakes.', '4 cuts · −21.6 s'],
  ['Cut every um and pause over a second.', '17 cuts · −38.4 s'],
  ['Find me three Shorts with captions.', '3 Shorts · 0:27–0:37'],
] as const

/** The left panel's live demo: a note types itself out, then the edit it produced lands. */
function NoteLoop() {
  const [i, setI] = useState(0)
  const [n, setN] = useState(0)
  const [note, result] = NOTES[i]
  useEffect(() => {
    if (n < note.length) {
      const id = setTimeout(() => setN(n + 1), 32)
      return () => clearTimeout(id)
    }
    const id = setTimeout(() => {
      setI((i + 1) % NOTES.length)
      setN(0)
    }, 2600)
    return () => clearTimeout(id)
  }, [n, note, i])
  const done = n >= note.length
  return (
    <div className="w-full max-w-[440px] rounded-xl border border-fog-100/15 bg-night-900/70 backdrop-blur-md p-4 shadow-print">
      <div className="flex items-center justify-between">
        <span className="eyebrow">Your note</span>
        <span className="font-mono text-[10.5px] text-fog-500">
          {i + 1} / {NOTES.length}
        </span>
      </div>
      <p className="mt-2 min-h-[3em] text-[16px] leading-relaxed text-fog-100">
        {note.slice(0, n)}
        <span className="inline-block w-[2px] h-[1.05em] align-[-3px] ml-0.5 bg-accent-400 animate-pulse" />
      </p>
      <div className="mt-3 h-7 flex items-center">
        <AnimatePresence mode="wait">
          {done && (
            <motion.span
              key={i}
              initial={{ opacity: 0, y: 8, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.35, ease }}
              className="inline-flex items-center gap-2 rounded-full border border-accent-400/50 bg-accent-400/10 px-3 h-7 font-mono text-[12px] text-accent-200"
            >
              <Wand2 size={12} />
              {result}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

function Field({
  label,
  children,
  hint,
}: {
  label: string
  children: React.ReactNode
  hint?: React.ReactNode
}) {
  return (
    <label className="grid gap-1.5">
      <span className="flex items-center justify-between text-[12.5px] font-medium text-fog-300">
        {label}
        {hint}
      </span>
      {children}
    </label>
  )
}
const strength = (p: string) =>
  (p.length >= 8 ? 1 : 0) +
  (/[A-Z]/.test(p) && /[a-z]/.test(p) ? 1 : 0) +
  (/\d/.test(p) ? 1 : 0) +
  (/[^A-Za-z0-9]/.test(p) || p.length >= 14 ? 1 : 0)

export default function SignIn() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const [mode, setMode] = useState<'in' | 'up'>(params.get('mode') === 'up' ? 'up' : 'in')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [err, setErr] = useState('')
  const session = useSession()
  const server = !!session.providers
  const score = strength(password)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setErr('Enter an email address like name@example.com.')
      return
    }
    if (mode === 'up' && password.length < 8) {
      setErr('Use at least 8 characters for your password.')
      return
    }
    if (mode === 'in' && !password) {
      setErr('Enter your password.')
      return
    }
    setErr('')
    setBusy(true)
    if (!server) {
      setTimeout(() => nav('/projects'), 400)
      return
    }
    try {
      if (mode === 'in') await session.signIn(email, password)
      else await session.register(name || email.split('@')[0], email, password)
      nav('/projects')
    } catch (x) {
      setErr((x as Error).message)
      setBusy(false)
    }
  }
  const google = () => {
    if (server) {
      setErr('Google sign-in needs OAuth credentials on the server. Use email for now.')
      return
    }
    setBusy(true)
    setTimeout(() => nav('/projects'), 400)
  }
  const demo = () => {
    setMode('in')
    setEmail('demo@cutline.dev')
    setPassword('demo1234')
    setErr('')
  }

  return (
    <div className="min-h-full grid lg:grid-cols-[1.1fr_1fr] bg-ink-950">
      {/* the picture */}
      <aside className="relative overflow-hidden h-56 sm:h-72 lg:sticky lg:top-0 lg:self-start lg:h-[100svh]">
        <Clip name="studio-hd" eager className="absolute inset-0 w-full h-full object-[18%_50%]" />
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(6,16,18,.55),rgba(6,16,18,.15)_35%,rgba(6,16,18,.92))]" />
        <div className="absolute inset-0 mix-blend-soft-light bg-[linear-gradient(120deg,rgba(0,120,130,.5),rgba(255,140,60,.3))]" />
        <div aria-hidden className="absolute inset-6 lg:inset-10 pointer-events-none">
          {[
            'left-0 top-0 border-l border-t',
            'right-0 top-0 border-r border-t',
            'left-0 bottom-0 border-l border-b',
            'right-0 bottom-0 border-r border-b',
          ].map(c => (
            <span key={c} className={'absolute w-6 h-6 border-fog-100/60 ' + c} />
          ))}
        </div>
        <div className="absolute left-6 right-6 top-6 lg:left-10 lg:right-10 lg:top-10 flex items-center justify-between">
          <Link to="/" className="pl-3 pt-2">
            <Logo />
          </Link>
          <span className="hidden sm:flex items-center gap-2 pr-3 pt-2 font-mono text-[11px] tracking-[0.1em] text-fog-100/80">
            <span className="w-2 h-2 rounded-full bg-coral-500 animate-pulse" />
            REC · CAM A
          </span>
        </div>
        <div className="hidden lg:flex absolute left-10 right-10 bottom-10 flex-col gap-8 pl-3 pb-8">
          <h2 className="font-serif text-[clamp(52px,5.4vw,88px)] leading-[0.9]">
            Edit video
            <br />
            by <i className="text-accent-400">describing</i> it.
          </h2>
          <NoteLoop />
        </div>
      </aside>

      {/* the form */}
      <main className="relative flex flex-col px-6 sm:px-10 lg:px-16 py-8">
        <div className="flex items-center justify-between">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-[13.5px] text-fog-400 hover:text-fog-100 transition-colors"
          >
            <ArrowLeft size={15} />
            Back to site
          </Link>
          <span className="text-[13px] text-fog-500">
            {mode === 'in' ? 'New here?' : 'Have an account?'}{' '}
            <button
              onClick={() => {
                setMode(mode === 'in' ? 'up' : 'in')
                setErr('')
              }}
              className="text-fog-100 hover:text-accent-300 font-medium"
            >
              {mode === 'in' ? 'Create an account' : 'Sign in'}
            </button>
          </span>
        </div>

        <div className="flex-1 grid place-items-center py-10">
          <div className="w-full max-w-[400px]">
            <AnimatePresence mode="wait">
              <motion.div
                key={mode}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.35, ease }}
              >
                <div className="eyebrow text-accent-300">
                  {mode === 'in' ? 'Welcome back' : 'Free to start · no card'}
                </div>
                <h1 className="mt-3 font-serif text-[44px] sm:text-[52px] leading-[0.95]">
                  {mode === 'in' ? (
                    <>
                      Pick up
                      <br />
                      <i>where you cut.</i>
                    </>
                  ) : (
                    <>
                      Make your
                      <br />
                      <i>first cut.</i>
                    </>
                  )}
                </h1>
              </motion.div>
            </AnimatePresence>

            <div
              role="tablist"
              className="mt-8 grid grid-cols-2 rounded-lg bg-ink-900 ring-1 ring-ink-700 p-1"
            >
              {(['in', 'up'] as const).map(m => (
                <button
                  key={m}
                  role="tab"
                  aria-selected={mode === m}
                  onClick={() => {
                    setMode(m)
                    setErr('')
                  }}
                  className={clsx(
                    'relative h-9 rounded-md text-[13.5px] font-medium transition-colors',
                    mode === m ? 'text-fog-100' : 'text-fog-400 hover:text-fog-200',
                  )}
                >
                  {mode === m && (
                    <motion.span
                      layoutId="auth-tab"
                      className="absolute inset-0 rounded-md bg-ink-750 ring-1 ring-ink-600"
                      transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                    />
                  )}
                  <span className="relative">{m === 'in' ? 'Sign in' : 'Create account'}</span>
                </button>
              ))}
            </div>

            <button
              onClick={google}
              disabled={busy}
              className="mt-5 w-full h-11 rounded-lg border border-ink-600 bg-ink-900 hover:bg-ink-850 hover:border-ink-500 flex items-center justify-center gap-2.5 text-[14px] font-medium transition-colors disabled:opacity-50"
            >
              <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden>
                <path
                  fill="#FFC107"
                  d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
                />
                <path
                  fill="#FF3D00"
                  d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
                />
                <path
                  fill="#4CAF50"
                  d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
                />
                <path
                  fill="#1976D2"
                  d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
                />
              </svg>
              Continue with Google
            </button>
            <div className="my-5 flex items-center gap-3 font-mono text-[10.5px] uppercase tracking-[0.14em] text-fog-500">
              <span className="h-px flex-1 bg-ink-700" />
              or with email
              <span className="h-px flex-1 bg-ink-700" />
            </div>

            <form onSubmit={submit} className="grid gap-4" noValidate>
              <AnimatePresence initial={false}>
                {mode === 'up' && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.25, ease }}
                    className="overflow-hidden"
                  >
                    <Field label="Name">
                      <input
                        className="input h-11"
                        value={name}
                        onChange={e => setName(e.target.value)}
                        placeholder="What should we call you?"
                        autoComplete="name"
                      />
                    </Field>
                  </motion.div>
                )}
              </AnimatePresence>
              <Field label="Email">
                <input
                  className={clsx('input h-11', err.includes('email') && 'border-coral-500')}
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  type="email"
                  autoComplete="email"
                  placeholder="you@studio.com"
                />
              </Field>
              <Field
                label="Password"
                hint={
                  mode === 'up' ? (
                    <span className="text-[12px] font-normal text-fog-500">At least 8 characters</span>
                  ) : undefined
                }
              >
                <span className="relative">
                  <input
                    className="input h-11 pr-10"
                    type={show ? 'text' : 'password'}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
                    placeholder={mode === 'in' ? 'Your password' : 'Make it a good one'}
                  />
                  <button
                    type="button"
                    aria-label={show ? 'Hide password' : 'Show password'}
                    onClick={() => setShow(s => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-fog-400 hover:text-fog-100"
                  >
                    {show ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </span>
              </Field>
              {mode === 'up' && (
                <div className="-mt-1 flex items-center gap-2" aria-live="polite">
                  <div className="flex-1 grid grid-cols-4 gap-1">
                    {[0, 1, 2, 3].map(k => (
                      <span
                        key={k}
                        className={clsx(
                          'h-1 rounded-full transition-colors duration-300',
                          k < score
                            ? ['bg-coral-400', 'bg-lilac-400', 'bg-jade-400', 'bg-jade-400'][score - 1]
                            : 'bg-ink-700',
                        )}
                      />
                    ))}
                  </div>
                  <span className="w-14 text-right text-[11.5px] text-fog-500">
                    {password ? ['Too short', 'Weak', 'Okay', 'Good', 'Strong'][score] : ''}
                  </span>
                </div>
              )}
              <AnimatePresence>
                {err && (
                  <motion.p
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    role="alert"
                    className="text-[13px] text-coral-400 -mt-1"
                  >
                    {err}
                  </motion.p>
                )}
              </AnimatePresence>
              <button
                type="submit"
                disabled={busy}
                className="group mt-1 h-11 rounded-lg bg-accent-400 hover:bg-accent-300 text-ink-950 text-[14.5px] font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 shadow-glow"
              >
                {busy ? (
                  <Loader2 size={17} className="animate-spin" />
                ) : (
                  <>
                    {mode === 'in' ? 'Sign in' : 'Create account'}
                    <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-6 rounded-lg border border-dashed border-ink-600 px-4 py-3 flex items-center gap-3 text-[12.5px] text-fog-400">
              {server ? (
                <>
                  <span className="flex-1">Just looking around? Try the demo account.</span>
                  <button
                    onClick={demo}
                    className="shrink-0 h-8 px-3 rounded-md bg-ink-800 hover:bg-ink-750 text-fog-100 font-medium"
                  >
                    Use demo
                  </button>
                </>
              ) : (
                <>
                  <span className="flex-1">No server running, so you’ll continue in the offline demo.</span>
                  <button
                    onClick={() => nav('/editor')}
                    className="shrink-0 h-8 px-3 rounded-md bg-ink-800 hover:bg-ink-750 text-fog-100 font-medium"
                  >
                    Open demo
                  </button>
                </>
              )}
            </div>
            {mode === 'up' && (
              <p className="mt-4 text-[12px] leading-relaxed text-fog-500">
                Your recordings stay yours. The AI only reads transcripts and timings to propose edits, and
                nothing is applied without you.
              </p>
            )}
          </div>
        </div>
      </main>
    </div>
  )
}
