import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  animate,
  AnimatePresence,
  motion,
  useInView,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
} from 'framer-motion'
import { ArrowRight, ArrowUpRight, Check, Pause, Play } from 'lucide-react'
import clsx from 'clsx'
import { Button, Kbd } from '../components/ui'
import { MarketingLayout } from '../components/site'
import { CountUp, Lines, Reveal, Rule, ease, lockScroll } from '../components/fx/motion'
import Story, { Clip, media } from './landing/Story'
import Marquee from './landing/Marquee'

const W = 'max-w-[1240px] mx-auto px-5 md:px-10'

/* Section heading: mono label on a hairline, then the serif headline. */
function Head({
  n,
  label,
  children,
  className,
}: {
  n: string
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={className}>
      <div className="flex items-center justify-between eyebrow">
        <span>{n}</span>
        <span>{label}</span>
      </div>
      <Rule className="mt-3" />
      <h2 className="mt-8 font-serif text-[40px] md:text-[64px] leading-[0.98] max-w-[22ch]">
        <Lines lines={Array.isArray(children) ? children : [children]} />
      </h2>
    </div>
  )
}

/* ================= The live product shot: a small editor that really plays and skips its cuts ================= */
type Cut = 'ai' | null
const SCRIPT: [string, number, number, Cut, string?][] = [
  ['Okay, is it recording?', 0, 1.6, 'ai', 'Pre-roll'],
  ['Welcome back to Small Room Sound.', 1.6, 3.6, null],
  ['Most people think a home studio costs,', 3.6, 6.0, null],
  ['uh,', 6.0, 6.5, 'ai', 'Filler word'],
  ['thousands of dollars.', 6.5, 7.9, null],
  ['It doesn’t. Sorry, let me say that again.', 7.9, 10.4, 'ai', 'Repeated take'],
  ['It really doesn’t.', 10.4, 11.6, null],
  ['Here’s everything I use.', 11.6, 13.2, null],
]
const END = 13.2
const CUTS = SCRIPT.filter(s => s[3]).map(s => [s[1], s[2]] as const)
const WORDS = SCRIPT.flatMap(([text, a, b, cut], li) => {
  const ws = text.split(' ')
  const d = (b - a) / ws.length
  return ws.map((w, k) => ({ w, a: a + k * d, b: a + (k + 1) * d, cut, li }))
})
const pct = (s: number) => `${(s / END) * 100}%`
const fmt = (s: number) => `0:${s.toFixed(1).padStart(4, '0')}`

function LiveEditor() {
  const ref = useRef<HTMLDivElement>(null)
  const visible = useInView(ref, { margin: '-10% 0px' })
  const [playing, setPlaying] = useState(true)
  const t = useMotionValue(CUTS[0][1])
  const head = useTransform(t, v => pct(v))
  const clock = useTransform(t, fmt)
  const [wi, setWi] = useState(0)
  const [skip, setSkip] = useState<number | null>(null)
  useEffect(() => {
    if (!visible || !playing || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let raf = 0,
      last = performance.now()
    const loop = (now: number) => {
      let v = t.get() + Math.min(0.05, (now - last) / 1000)
      last = now
      if (v >= END) v = 0
      const c = CUTS.findIndex(([a, b]) => v >= a && v < b)
      if (c >= 0) {
        v = CUTS[c][1]
        setSkip(c)
      }
      t.set(v)
      const i = WORDS.findIndex(w => v >= w.a && v < w.b)
      setWi(p => (i === p ? p : i))
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [visible, playing, t])
  useEffect(() => {
    if (skip === null) return
    const id = setTimeout(() => setSkip(null), 900)
    return () => clearTimeout(id)
  }, [skip])
  const cur = WORDS[wi] ?? WORDS[0]
  const line = SCRIPT[cur.li][0]
  const kept = END - CUTS.reduce((s, [a, b]) => s + b - a, 0)
  return (
    <div
      ref={ref}
      className="rounded-lg border border-fog-100/80 bg-ink-850 shadow-print overflow-hidden text-left"
    >
      <div className="flex items-center gap-3 h-11 px-4 border-b border-ink-700">
        <span className="font-mono text-[11.5px] text-fog-400">EP. 14</span>
        <span className="min-w-0 truncate text-[13px] text-fog-200">Home studio on a budget</span>
        <span className="ml-auto hidden sm:inline font-mono text-[11.5px] text-fog-400">
          3 cuts · −{(END - kept).toFixed(1)} s
        </span>
        <span className="rounded-[4px] bg-fog-100 px-2.5 py-1 text-[11.5px] font-medium text-ink-900">
          Export
        </span>
      </div>
      <div className="grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,.95fr)]">
        {/* transcript */}
        <div className="hidden md:block border-r border-ink-700 p-5">
          <div className="eyebrow">Transcript</div>
          <p className="mt-4 text-[14px] leading-[1.9] text-fog-200">
            {WORDS.map((w, i) => (
              <span key={i}>
                <span
                  className={clsx(
                    'rounded-[2px] transition-colors duration-150',
                    w.cut && 'text-accent-300/70 line-through decoration-accent-400 decoration-[1.5px]',
                    i === wi && !w.cut && 'bg-fog-100 text-ink-900',
                  )}
                >
                  {w.w}
                </span>{' '}
              </span>
            ))}
          </p>
        </div>
        {/* video */}
        <div className="p-4 md:p-5 flex flex-col">
          <div className="relative rounded-[4px] overflow-hidden bg-night-900 aspect-video">
            {['host', 'studio', 'duo'].map((v, k) => (
              <Clip
                key={v}
                name={v}
                className={clsx(
                  'absolute inset-0 w-full h-full transition-opacity duration-300',
                  k === Math.min(2, Math.floor(cur.li / 3)) ? 'opacity-100' : 'opacity-0',
                )}
              />
            ))}
            <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/60 to-transparent" />
            <span className="absolute bottom-3 inset-x-3 text-center text-[13px] md:text-[15px] font-semibold text-white [text-shadow:0_1px_3px_rgba(0,0,0,.8)]">
              {line}
            </span>
            {skip !== null && (
              <motion.span
                key={skip + '-' + Math.round(t.get() * 10)}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                className="absolute top-3 left-3 rounded-[3px] bg-accent-500 px-2 py-0.5 font-mono text-[11px] text-ink-950"
              >
                skipped: {SCRIPT.filter(s => s[3])[skip][4]?.toLowerCase()}
              </motion.span>
            )}
          </div>
          <div className="mt-3 flex items-center gap-3 text-[12px] text-fog-400">
            <button
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={() => setPlaying(p => !p)}
              className="w-7 h-7 rounded-full bg-fog-100 text-ink-900 grid place-items-center"
            >
              {playing ? (
                <Pause size={12} fill="currentColor" />
              ) : (
                <Play size={12} fill="currentColor" className="ml-px" />
              )}
            </button>
            <motion.span className="font-mono text-fog-300">{clock}</motion.span>
            <span className="font-mono">/ {fmt(END)}</span>
            <span className="ml-auto font-mono text-fog-300">plays as {fmt(kept)}</span>
          </div>
        </div>
        {/* plan */}
        <div className="hidden md:flex flex-col border-l border-ink-700 p-5">
          <div className="eyebrow">Your note</div>
          <p className="mt-3 font-serif italic text-[19px] leading-snug text-fog-100">
            “Tighten the opening and drop the retake.”
          </p>
          <div className="mt-5 eyebrow">Proposed</div>
          <ul className="mt-2 divide-y divide-ink-700 border-y border-ink-700 text-[12.5px]">
            {SCRIPT.filter(s => s[3]).map(([, a, b, , why], k) => (
              <li
                key={k}
                className={clsx(
                  'flex items-center gap-2.5 py-2 transition-colors duration-300',
                  skip === k && 'bg-accent-400/[.07]',
                )}
              >
                <span className="w-3.5 h-3.5 rounded-[3px] bg-fog-100 grid place-items-center">
                  <Check size={10} strokeWidth={3} className="text-ink-900" />
                </span>
                <span className="text-fog-200">{why}</span>
                <span className="ml-auto font-mono text-[11px] text-fog-400">
                  {a.toFixed(1)}–{b.toFixed(1)}s
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-auto pt-4 text-[12px] text-fog-400">
            Applied as one step. <Kbd>⌘Z</Kbd> puts it back.
          </div>
        </div>
      </div>
      {/* timeline */}
      <div className="border-t border-ink-700 px-4 md:px-5 py-4 bg-ink-900">
        <div className="relative">
          <div className="relative h-8 rounded-[3px] bg-ink-800 overflow-hidden">
            {SCRIPT.map(([, a, b, cut], k) => (
              <div
                key={k}
                className={clsx('absolute top-1 bottom-1', cut ? 'hatch' : 'bg-fog-100/85 rounded-[2px]')}
                style={{ left: `calc(${pct(a)} + 1px)`, width: `calc(${pct(b - a)} - 2px)` }}
              />
            ))}
          </div>
          <div className="mt-1 h-6 flex items-center gap-[2px] overflow-hidden">
            {Array.from({ length: 132 }).map((_, i) => {
              const s = (i / 132) * END
              const cut = CUTS.some(([a, b]) => s >= a && s < b)
              return (
                <span
                  key={i}
                  className={clsx('flex-1 rounded-[1px]', cut ? 'bg-accent-400/45' : 'bg-fog-400/60')}
                  style={{ height: `${18 + Math.abs(Math.sin(i * 1.7) * 60) + (i % 7) * 3}%` }}
                />
              )
            })}
          </div>
          <motion.div className="absolute -top-1.5 -bottom-1 w-px bg-accent-500" style={{ left: head }}>
            <span className="absolute -top-0.5 -left-[4px] w-[9px] h-[9px] bg-accent-500 [clip-path:polygon(0_0,100%_0,50%_100%)]" />
          </motion.div>
        </div>
        <div className="mt-2 flex justify-between font-mono text-[10.5px] text-fog-500">
          <span>0:00</span>
          <span>0:05</span>
          <span>0:10</span>
          <span>{fmt(END)}</span>
        </div>
      </div>
    </div>
  )
}

/* ================= Opening: a film-leader countdown, then the picture cuts in ================= */
/* the opening waits for the hero shot's poster (and the fonts), never longer than a few seconds */
const heroReady = () =>
  new Promise<void>(res => {
    const img = new Image()
    img.onload = img.onerror = () => res()
    img.src = media('studio-hd.jpg')
    setTimeout(res, 4000)
  })
let introPlayed = false

function Leader({ n, sweep, pct }: { n: number; sweep: MotionValue<number>; pct: number }) {
  const bg = useTransform(
    sweep,
    v => `conic-gradient(from 0deg, rgba(255,123,61,.32) ${v * 360}deg, rgba(255,123,61,0) ${v * 360}deg)`,
  )
  return (
    <div className="absolute inset-0 grid place-items-center text-fog-100">
      <div aria-hidden className="absolute inset-0">
        <div className="absolute left-0 right-0 top-1/2 h-px bg-fog-100/15" />
        <div className="absolute top-0 bottom-0 left-1/2 w-px bg-fog-100/15" />
      </div>
      <div className="relative w-[min(62vw,340px)] aspect-square rounded-full">
        <motion.div className="absolute inset-0 rounded-full" style={{ background: bg }} />
        <div className="absolute inset-0 rounded-full border border-fog-100/40" />
        <div className="absolute inset-[9%] rounded-full border border-fog-100/25" />
        <AnimatePresence mode="popLayout">
          <motion.span
            key={n}
            initial={{ opacity: 0, scale: 1.25, filter: 'blur(6px)' }}
            animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ duration: 0.28 }}
            className="absolute inset-0 grid place-items-center font-serif text-[min(44vw,240px)] leading-none"
          >
            {n}
          </motion.span>
        </AnimatePresence>
      </div>
      <div className="absolute inset-x-5 md:inset-x-10 top-6 flex justify-between eyebrow text-fog-300">
        <span>Cutline · Reel 01</span>
        <span>24 fps · 2.39:1</span>
      </div>
      <div className="absolute inset-x-5 md:inset-x-10 bottom-6 flex items-end justify-between eyebrow text-fog-300">
        <span>Ep. 14 — Small Room Sound</span>
        <span className="text-right">
          Loading {pct}%
          <span className="block mt-2 w-32 h-px bg-fog-100/20">
            <span
              className="block h-full bg-accent-400 transition-[width] duration-300"
              style={{ width: `${pct}%` }}
            />
          </span>
        </span>
      </div>
    </div>
  )
}

function Opening({ onReveal, onDone }: { onReveal: () => void; onDone: () => void }) {
  const [n, setN] = useState(3)
  const [pct, setPct] = useState(8)
  const [phase, setPhase] = useState<'count' | 'cut' | 'gone'>('count')
  const sweep = useMotionValue(0)
  useEffect(() => {
    lockScroll(true)
    let cancelled = false
    const ready = Promise.all([heroReady(), document.fonts?.ready ?? Promise.resolve()]).then(
      () => !cancelled && setPct(p => Math.max(p, 100)),
    )
    const tick = (k: number) =>
      new Promise<void>(res => {
        setN(k)
        sweep.set(0)
        animate(sweep, 1, { duration: 0.62, ease: 'linear', onComplete: () => res() })
      })
    const bump = setInterval(() => setPct(p => Math.min(96, p + 7 + Math.round(Math.random() * 9))), 160)
    ;(async () => {
      await tick(3)
      await tick(2)
      await tick(1)
      await ready
      clearInterval(bump)
      if (cancelled) return
      setPct(100)
      setPhase('cut')
      onReveal()
      setTimeout(() => {
        if (cancelled) return
        setPhase('gone')
        lockScroll(false)
        onDone()
      }, 1250)
    })()
    return () => {
      cancelled = true
      clearInterval(bump)
      lockScroll(false)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (phase === 'gone') return null
  const t = { duration: 1.05, ease: [0.83, 0, 0.17, 1] as const }
  return (
    <div className="fixed inset-0 z-[400]" aria-label="Loading Cutline" role="status">
      {/* the leader sits on two halves that part like a curtain when the picture cuts in */}
      <motion.div
        className="absolute inset-x-0 top-0 h-1/2 overflow-hidden bg-night-900"
        animate={phase === 'cut' ? { y: '-100%' } : { y: 0 }}
        transition={{ ...t, delay: 0.25 }}
      >
        <div className="absolute inset-x-0 top-0 h-[100svh]">
          <Leader n={n} sweep={sweep} pct={pct} />
        </div>
      </motion.div>
      <motion.div
        className="absolute inset-x-0 bottom-0 h-1/2 overflow-hidden bg-night-900"
        animate={phase === 'cut' ? { y: '100%' } : { y: 0 }}
        transition={{ ...t, delay: 0.25 }}
      >
        <div className="absolute inset-x-0 bottom-0 h-[100svh]">
          <Leader n={n} sweep={sweep} pct={pct} />
        </div>
      </motion.div>
      {/* the cut: an orange line slices across, then a flash */}
      <motion.div
        className="absolute left-0 right-0 top-1/2 h-[2px] -mt-px bg-accent-400 origin-left shadow-[0_0_24px_rgba(255,123,61,.9)]"
        initial={{ scaleX: 0 }}
        animate={phase === 'cut' ? { scaleX: [0, 1, 1], opacity: [1, 1, 0] } : { scaleX: 0 }}
        transition={{ duration: 0.7, times: [0, 0.4, 1] }}
      />
      <motion.div
        className="absolute inset-0 bg-[#FFE3CF] pointer-events-none"
        initial={{ opacity: 0 }}
        animate={phase === 'cut' ? { opacity: [0, 0.5, 0] } : { opacity: 0 }}
        transition={{ duration: 0.5, delay: 0.2 }}
      />
    </div>
  )
}

/* ================= Hands-on: the working mini editor ================= */
function SeeIt() {
  return (
    <section className={clsx(W, 'py-24 md:py-36')}>
      <Head n="06" label="Hands-on">
        Now watch a real cut <i className="text-accent-400">play back.</i>
      </Head>
      <Reveal delay={0.1} className="mt-14 md:mt-20">
        <LiveEditor />
        <div className="mt-3 flex flex-wrap justify-between gap-2 text-[12.5px] text-fog-500">
          <span>The demo episode, playing with three proposed cuts applied. It skips them as it goes.</span>
          <span className="font-mono">Orange = proposed by AI · Teal = your own cuts</span>
        </div>
      </Reveal>
    </section>
  )
}

/* ================= 4. Features: alternating specimens, each a small working piece of the editor ================= */
function useLoop(ms: number, n: number) {
  const ref = useRef<HTMLDivElement>(null)
  const on = useInView(ref, { margin: '-15% 0px' })
  const [i, setI] = useState(0)
  useEffect(() => {
    if (!on) return
    const id = setInterval(() => setI(x => (x + 1) % n), ms)
    return () => clearInterval(id)
  }, [on, ms, n])
  return [ref, i] as const
}
function StrikeDemo() {
  const [ref, i] = useLoop(1400, 4)
  const words = 'Most people think a home studio costs, uh, um, thousands of dollars.'.split(' ')
  return (
    <div ref={ref} className="p-7 md:p-10">
      <p className="font-serif text-[26px] md:text-[32px] leading-[1.35]">
        {words.map((w, k) => {
          const target = w === 'uh,' || w === 'um,'
          const struck = target && i >= 1 && i <= 2
          return (
            <span key={k} className="relative inline-block mr-[0.28em]">
              <span
                className={clsx(
                  'transition-colors duration-300',
                  struck ? 'text-accent-400/70' : target && i === 0 ? 'bg-sky-400/15' : '',
                )}
              >
                {w}
              </span>
              {target && (
                <motion.span
                  className="absolute left-0 right-0 top-[55%] h-[2px] bg-accent-500 origin-left"
                  initial={false}
                  animate={{ scaleX: struck ? 1 : 0 }}
                  transition={{ duration: 0.35, ease }}
                />
              )}
            </span>
          )
        })}
      </p>
      <div className="mt-6 flex items-center gap-2 text-[13px] text-fog-400">
        {i === 0 ? (
          <>
            <Kbd>⇧</Kbd> select
          </>
        ) : i <= 2 ? (
          <>
            <Kbd>Del</Kbd> cut from the video, 0.9 s
          </>
        ) : (
          <>
            <Kbd>⌘Z</Kbd> restored
          </>
        )}
      </div>
    </div>
  )
}
function UndoDemo() {
  const [ref, i] = useLoop(1800, 2)
  const applied = i === 0
  const segs = applied
    ? [
        [0, 30],
        [30, 41, 1],
        [41, 63],
        [63, 75, 1],
        [75, 100],
      ]
    : [[0, 100]]
  return (
    <div ref={ref} className="p-7 md:p-10">
      <div className="relative h-12 bg-ink-800 rounded-[3px]">
        {segs.map(([a, b, x], k) => (
          <motion.div
            key={(applied ? 'a' : 'b') + k}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.4 }}
            className={clsx('absolute top-1.5 bottom-1.5', x ? 'hatch' : 'bg-fog-100/85 rounded-[2px]')}
            style={{ left: `calc(${a}% + 1px)`, width: `calc(${b - a}% - 2px)` }}
          />
        ))}
      </div>
      <div className="mt-5 grid gap-1.5 font-mono text-[12px]">
        <div
          className={clsx(
            'flex justify-between transition-opacity',
            applied ? 'text-fog-200' : 'text-fog-500 line-through',
          )}
        >
          <span>run 1 · “drop the retakes”</span>
          <span>2 cuts</span>
        </div>
        <div className="flex justify-between text-fog-200">
          <span>you · trimmed clip 4</span>
          <span>kept</span>
        </div>
      </div>
      <div className="mt-5 text-[13px] text-fog-400 flex items-center gap-2">
        <Kbd>⌘Z</Kbd> {applied ? 'Run applied' : 'Whole run undone — your own trim stays'}
      </div>
    </div>
  )
}
function CaptionDemo() {
  const [ref, i] = useLoop(380, 6)
  const w = ['Your', 'room', 'is', 'the', 'biggest', 'mic']
  const s = Math.floor(i / 3) * 3
  return (
    <div ref={ref} className="p-7 md:p-10 flex gap-8 md:gap-12 items-center justify-center">
      <div className="relative w-[150px] md:w-[190px] aspect-[9/16] shrink-0 rounded-[4px] overflow-hidden bg-night-900">
        <Clip name="laugh-v" className="absolute inset-0 w-full h-full" />
        <div className="absolute inset-x-2 bottom-[22%] text-center font-sans font-semibold text-[17px] leading-tight text-white [text-shadow:0_2px_0_rgba(0,0,0,.6)]">
          {w.slice(s, s + 3).map((x, k) => (
            <span key={x} className={clsx('mx-[2px]', s + k === i && 'text-[#FFD66B]')}>
              {x}
            </span>
          ))}
        </div>
      </div>
      <dl className="grid gap-3 text-[13px]">
        {[
          ['Timing', 'from each spoken word'],
          ['Style', 'bold, two to three words'],
          ['Edit', 'fix a typo in the transcript'],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="eyebrow">{k}</dt>
            <dd className="mt-1 text-fog-200">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
const FEATURES = [
  {
    t: 'Cut by striking words.',
    d: 'Select words in the transcript and press Delete. The video follows, frame accurate, and the cut shows up on the timeline like any other.',
    demo: <StrikeDemo />,
  },
  {
    t: 'Undo a whole instruction.',
    d: 'Everything from one request is grouped. One undo takes all of it back, and the edits you made by hand stay exactly where they were.',
    demo: <UndoDemo />,
  },
  {
    t: 'Captions that keep time.',
    d: 'Shorts get captions built from word timings, styled for vertical video. Change a word in the transcript and the caption changes too.',
    demo: <CaptionDemo />,
  },
]
const SMALL = [
  [
    'Checked before applied',
    'Every proposed edit is validated against your timeline. Anything that doesn’t fit is rejected, not guessed.',
  ],
  [
    'A history you can walk back',
    'Jump to any earlier version or restore a snapshot. Nothing is overwritten.',
  ],
  ['Review links', 'Send a link to a cut. Reviewers watch and comment without an account.'],
  ['Free or local models', 'Runs on free-tier models or ones on your own machine. No credit card to start.'],
]
function Features() {
  return (
    <section id="features" className={clsx(W, 'scroll-mt-20 py-20 md:py-28')}>
      <Head n="07" label="Features">
        The parts that make the cut <i>trustworthy.</i>
      </Head>
      <div className="mt-14 md:mt-20 grid gap-16 md:gap-24">
        {FEATURES.map((f, i) => (
          <div
            key={f.t}
            className={clsx(
              'grid md:grid-cols-[1fr_1.3fr] gap-8 md:gap-16 items-center',
              i % 2 && 'md:[&>*:first-child]:order-2',
            )}
          >
            <Reveal>
              <span className="font-mono text-[12px] text-fog-500">3.{i + 1}</span>
              <h3 className="mt-3 font-serif text-[34px] md:text-[44px] leading-[1.02]">{f.t}</h3>
              <p className="mt-4 text-[16px] leading-relaxed text-fog-400 max-w-[42ch]">{f.d}</p>
            </Reveal>
            <Reveal delay={0.1} className="rounded-lg border border-ink-600 bg-ink-850 shadow-lift">
              {f.demo}
            </Reveal>
          </div>
        ))}
      </div>
      <div className="mt-20 md:mt-28 grid sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-10">
        {SMALL.map(([t, d], i) => (
          <Reveal key={t} delay={i * 0.06} className="border-t border-ink-600 pt-4">
            <h4 className="text-[15px] font-medium">{t}</h4>
            <p className="mt-2 text-[14px] leading-relaxed text-fog-400">{d}</p>
          </Reveal>
        ))}
      </div>
    </section>
  )
}

/* ================= 5. Principle: the one dark band ================= */
function Principle() {
  const ops = [
    ['cut', '0:00.0 → 0:08.2', 'ok'],
    ['cut', '0:41.3 → 0:47.9', 'ok'],
    ['cut', '3:52.0 → 4:10.0', 'rejected · past the end of the recording'],
    ['addShorts', '3 sequences', 'ok'],
  ]
  return (
    <section className="bg-night-900 text-[#EDE8DD]">
      <div className={clsx(W, 'py-24 md:py-36 grid lg:grid-cols-[1.2fr_1fr] gap-14 lg:gap-24 items-end')}>
        <div>
          <div className="font-mono text-[11.5px] uppercase tracking-[0.12em] text-[#9C958A]">
            08 — The rule
          </div>
          <h2 className="mt-8 font-serif text-[46px] md:text-[80px] leading-[0.95]">
            <Lines
              lines={[
                'The AI never',
                <>
                  touches <i className="text-[#FF7B3D]">your video.</i>
                </>,
              ]}
            />
          </h2>
          <Reveal delay={0.2}>
            <p className="mt-8 max-w-[48ch] text-[17px] leading-relaxed text-[#B8B1A5]">
              It reads your recording as text and timings, and can only propose small, typed edits. Each one
              is checked against your timeline before it’s shown to you — and nothing is applied until you say
              so.
            </p>
          </Reveal>
        </div>
        <Reveal delay={0.15}>
          <div className="font-mono text-[12.5px] border-t border-[#3A3732]">
            {ops.map(([op, at, res]) => (
              <div
                key={at}
                className="grid grid-cols-[84px_1fr] sm:grid-cols-[84px_150px_1fr] gap-x-3 gap-y-1 py-3.5 border-b border-[#3A3732]"
              >
                <span className="text-[#FF7B3D]">{op}</span>
                <span className="text-[#EDE8DD]">{at}</span>
                <span
                  className={clsx(
                    'col-start-2 sm:col-start-auto',
                    res === 'ok' ? 'text-[#8DBE9D]' : 'text-[#E2A04F]',
                  )}
                >
                  {res}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-4 text-[13px] text-[#9C958A]">Validation log from the demo episode.</p>
        </Reveal>
      </div>
    </section>
  )
}

/* ================= 7. Numbers ================= */
function Numbers() {
  const items = [
    { n: 14, l: 'edits planned from one sentence' },
    { n: 43.6, s: ' s', d: 1, l: 'of dead air and retakes removed' },
    { n: 3, l: 'Shorts found in a 3:47 recording' },
    { n: 1, l: 'undo to revert a whole instruction' },
  ]
  return (
    <section className={clsx(W, 'py-16 md:py-20')}>
      <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-fog-100">
        {items.map((it, i) => (
          <Reveal
            key={it.l}
            delay={i * 0.06}
            className={clsx(
              'py-8 pr-6 border-b border-ink-700 lg:border-b-0',
              i % 2 === 0 && 'border-r lg:border-r-0',
              'lg:border-r lg:last:border-r-0 lg:pl-6 lg:first:pl-0',
            )}
          >
            <div
              className={clsx(
                'font-serif text-[56px] md:text-[80px] leading-none',
                i % 2 === 1 && 'pl-6 lg:pl-0',
              )}
            >
              <CountUp to={it.n} decimals={it.d ?? 0} suffix={it.s ?? ''} />
            </div>
            <p className={clsx('mt-3 text-[14px] text-fog-400 max-w-[22ch]', i % 2 === 1 && 'pl-6 lg:pl-0')}>
              {it.l}
            </p>
          </Reveal>
        ))}
      </div>
      <p className="mt-4 text-[12.5px] text-fog-500">From the built-in demo episode.</p>
    </section>
  )
}

/* ================= 8. Closing ================= */
function Closing() {
  const nav = useNavigate()
  return (
    <section className={clsx(W, 'pt-16 pb-24 md:pt-24 md:pb-32')}>
      <Rule />
      <div className="mt-12 md:mt-16 grid md:grid-cols-[1.4fr_1fr] gap-10 items-end">
        <h2 className="font-serif text-[48px] md:text-[96px] leading-[0.92]">
          <Lines lines={['Try one sentence', <i key="i">on the demo.</i>]} />
        </h2>
        <Reveal delay={0.15}>
          <p className="text-[16px] leading-relaxed text-fog-400 max-w-[38ch]">
            The demo episode is already loaded. Nothing to install, nothing to upload, no account.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button size="lg" variant="agent" onClick={() => nav('/editor')}>
              Open the editor <ArrowRight size={16} />
            </Button>
            <Button size="lg" variant="ghost" onClick={() => nav('/share/short-8')}>
              See a review link <ArrowUpRight size={16} />
            </Button>
          </div>
        </Reveal>
      </div>
    </section>
  )
}

export default function Landing() {
  const reduced = useReducedMotion()
  const skip = introPlayed || !!reduced
  const [show, setShow] = useState(!skip)
  const [revealed, setRevealed] = useState(skip)
  return (
    <MarketingLayout overlay>
      {show && (
        <Opening
          onReveal={() => setRevealed(true)}
          onDone={() => {
            introPlayed = true
            setShow(false)
          }}
        />
      )}
      <Story revealed={revealed} />
      <Marquee />
      <SeeIt />
      <Features />
      <Principle />
      <Numbers />
      <Closing />
    </MarketingLayout>
  )
}
