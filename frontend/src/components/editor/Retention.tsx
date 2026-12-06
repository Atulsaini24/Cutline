/* The viewer drop-off curve: an estimate of how many viewers are still watching at each moment, drawn from
   the edit as it stands (hook, pacing, how often the picture changes). The dips are a click from playing or
   being fixed by the AI. Labelled as an estimate everywhere, since it is a model and not real analytics. */
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Play, TrendingDown, Upload, Wand2, X } from 'lucide-react'
import { create } from 'zustand'
import { toast } from 'sonner'
import clsx from 'clsx'
import { useEditor, usePlayback } from '../../store/editor'
import {
  calibrate,
  parseRetention,
  realAt,
  type RealCurve,
  type Retention,
} from '../../../../shared/retention'
import { INDEX } from '../../lib/sample'

/** Real-numbers calibration, kept in this browser: one factor for how fast this creator's viewers really leave,
 *  and each project's imported curve for drawing over the estimate. */
interface RetCal {
  k: number
  real: Record<string, RealCurve>
  fits: number
  set: (p: Partial<Omit<RetCal, 'set'>>) => void
}
const LS = 'cutline.retention.v1'
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(LS) ?? '{}')
  } catch {
    return {}
  }
})()
export const useRetCal = create<RetCal>((set, get) => ({
  k: typeof saved.k === 'number' ? saved.k : 1,
  real: saved.real ?? {},
  fits: saved.fits ?? 0,
  set: p => {
    set(p)
    const { k, real, fits } = get()
    try {
      localStorage.setItem(LS, JSON.stringify({ k, real, fits }))
    } catch {
      /* storage full: keep it for this visit */
    }
  },
}))
const realPath = (c: RealCurve, w: number, y: (p: number) => number) => {
  const r0 = realAt(c, 0) || 100
  return c.points
    .map(
      (p, i) => `${i ? 'L' : 'M'}${(p.f * w).toFixed(1)},${y(Math.min(100, (p.pct / r0) * 100)).toFixed(1)}`,
    )
    .join('')
}

const ts = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const tone = (p: number) => (p >= 55 ? 'text-jade-400' : p >= 35 ? 'text-accent-300' : 'text-coral-500')
const REASON: Record<string, string> = { hook: 'Opening', drag: 'Slow', stale: 'Static' }

/** The faint curve drawn behind the ruler ticks, on the same scale as the timeline. */
export function RetentionLine({ ret, k, h }: { ret: Retention; k: number; h: number }) {
  const real = useRetCal(s => s.real[useEditor.getState().projectId ?? ''])
  if (ret.points.length < 2) return null
  const w = ret.points[ret.points.length - 1].t * k
  const y = (p: number) => 2 + (h - 4) * (1 - p / 100)
  const d = ret.points
    .map((p, i) => `${i ? 'L' : 'M'}${(p.t * k).toFixed(1)},${y(p.pct).toFixed(1)}`)
    .join('')
  return (
    <svg aria-hidden className="absolute left-0 top-0 pointer-events-none" width={w} height={h}>
      {ret.dips.map(dp => (
        <rect
          key={dp.a}
          x={dp.a * k}
          width={(dp.b - dp.a) * k}
          y={0}
          height={h}
          className="fill-coral-500/10"
        />
      ))}
      <path d={`${d}L${w},${h}L0,${h}Z`} className="fill-sky-400/[.07]" />
      <path d={d} fill="none" strokeWidth={1.25} className="stroke-sky-400/50" />
      {real && (
        <path
          d={realPath(real, w, y)}
          fill="none"
          strokeWidth={1.25}
          strokeDasharray="3 2"
          className="stroke-amber-300/70"
        />
      )}
    </svg>
  )
}

/** Keep the popover inside the window: as wide as fits (up to 330 px), shifted left if needed, and no taller than the room above. */
const popStyle = (el: HTMLElement | null) => {
  const r = el?.getBoundingClientRect()
  const w = Math.min(330, innerWidth - 24)
  const left = r ? Math.min(0, innerWidth - 12 - w - r.left) : 0
  return {
    width: w,
    left: r ? Math.max(12 - r.left, left) : 0,
    maxHeight: Math.max(220, (r?.top ?? 600) - 48),
  }
}

export function RetentionButton({ ret }: { ret: Retention }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const { send, busy, setMarks, projectId, tl } = useEditor()
  const cal = useRetCal()
  const real = cal.real[projectId ?? '']
  const [paste, setPaste] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const applyReal = (text: string) => {
    const c = parseRetention(text)
    if ('error' in c) {
      toast.error('Couldn’t read those numbers', { description: c.error })
      return
    }
    // calibrate against the edit as it stands; blend with earlier fits so one odd video doesn't swing it
    const fit = calibrate(INDEX, tl, c)
    const k = Math.round(((cal.k * cal.fits + fit.k) / (cal.fits + 1)) * 100) / 100
    cal.set({ real: { ...cal.real, [projectId ?? '']: c }, k, fits: cal.fits + 1 })
    setPaste(null)
    toast.success('Using your real numbers', {
      description: `${c.points.length} points. The estimate now runs ×${k} (it was off by ${fit.before} points on average; ${fit.after} after calibrating).`,
    })
  }
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    addEventListener('pointerdown', off)
    addEventListener('keydown', esc)
    return () => {
      removeEventListener('pointerdown', off)
      removeEventListener('keydown', esc)
    }
  }, [open])
  if (ret.points.length < 2) return null
  const dur = ret.points[ret.points.length - 1].t
  const W = 300,
    H = 90
  const x = (t: number) => (t / dur) * W,
    y = (p: number) => 4 + (H - 8) * (1 - p / 100)
  const d = ret.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.pct).toFixed(1)}`).join('')
  const play = (a: number, b: number) => {
    setMarks({ in: a, out: b })
    const p = usePlayback.getState()
    p.setT(Math.max(0, a - 500))
    p.setPlaying(true)
  }
  const fix = (fixes: string[]) => {
    setOpen(false)
    send(
      fixes.length === 1
        ? fixes[0]
        : `Fix these spots where viewers are likely to leave: ${fixes.join(' Also: ')}`,
    )
  }
  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title="Estimated viewers still watching at the end"
        className={clsx(
          'h-7 pl-1.5 pr-2 rounded-md flex items-center gap-1.5 text-[12px] transition-colors hover:bg-ink-800',
          open && 'bg-ink-750',
        )}
      >
        <TrendingDown size={14} className={tone(ret.end)} />
        <span className="text-fog-400 max-sm:hidden">Viewers</span>
        <motion.span
          key={Math.round(ret.end)}
          initial={{ y: -6, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          className={clsx('font-mono font-medium tabular-nums', tone(ret.end))}
        >
          {Math.round(ret.end)}%
        </motion.span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.15 }}
            style={popStyle(box.current)}
            className="absolute bottom-9 z-50 overflow-y-auto overscroll-contain rounded-xl border border-ink-600 bg-ink-850 p-3.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,.9)]"
          >
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-[13.5px] font-medium text-fog-100">Viewer drop-off</p>
              <span
                className="text-[10.5px] uppercase tracking-wide text-fog-500 border border-ink-600 rounded px-1.5"
                title={
                  cal.k !== 1
                    ? `Calibrated with your real numbers: your viewers leave ${cal.k}× as fast as the default model`
                    : undefined
                }
              >
                {cal.k !== 1 ? 'Estimate · calibrated' : 'Estimate'}
              </span>
            </div>
            <p className="text-[11.5px] leading-snug text-fog-500 mt-0.5">
              About <span className={clsx('font-mono', tone(ret.end))}>{Math.round(ret.end)}%</span> might
              still be watching at the end (average {ret.avg}%). Modelled from your hook, pacing and how often
              the picture changes
              {cal.k !== 1 ? `, calibrated to your real numbers (×${cal.k})` : ', not from real analytics'}.
            </p>
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="mt-2.5 w-full h-[90px] rounded-md bg-ink-900 cursor-pointer"
              role="img"
              aria-label={`Estimated retention curve ending at ${Math.round(ret.end)} percent`}
              onClick={e => {
                const r = (e.currentTarget as SVGElement).getBoundingClientRect()
                const t = ((e.clientX - r.left) / r.width) * dur
                usePlayback.getState().setT(Math.max(0, Math.min(dur, t)))
              }}
            >
              {[25, 50, 75].map(p => (
                <line
                  key={p}
                  x1={0}
                  x2={W}
                  y1={y(p)}
                  y2={y(p)}
                  className="stroke-ink-700"
                  strokeDasharray="2 3"
                />
              ))}
              {ret.dips.map(dp => (
                <rect
                  key={dp.a}
                  x={x(dp.a)}
                  width={Math.max(2, x(dp.b) - x(dp.a))}
                  y={0}
                  height={H}
                  className="fill-coral-500/15"
                />
              ))}
              <path d={`${d}L${W},${H}L0,${H}Z`} className="fill-sky-400/10" />
              <path d={d} fill="none" strokeWidth={1.75} className="stroke-sky-400" />
              {real && (
                <path
                  d={realPath(real, W, y)}
                  fill="none"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                  className="stroke-amber-300"
                />
              )}
            </svg>
            <div className="flex justify-between font-mono text-[10px] text-fog-500 mt-0.5">
              <span>0:00</span>
              <span>{ts(dur)}</span>
            </div>
            {real && (
              <p className="mt-1 text-[11px] text-fog-500 flex items-center gap-1.5">
                <span className="inline-block w-4 border-t border-dashed border-amber-300" />
                Your real numbers{' '}
                <button
                  onClick={() => {
                    const r = { ...cal.real }
                    delete r[projectId ?? '']
                    cal.set({ real: r })
                  }}
                  className="ml-auto text-fog-500 hover:text-coral-400 inline-flex items-center gap-0.5"
                >
                  <X size={11} />
                  Remove
                </button>
              </p>
            )}
            <input
              ref={file}
              type="file"
              accept=".csv,.tsv,.txt,text/csv"
              hidden
              onChange={async e => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) applyReal(await f.text())
              }}
            />
            {paste === null ? (
              <div className="mt-2 flex items-center gap-2 text-[11.5px]">
                <button
                  onClick={() => file.current?.click()}
                  className="h-7 px-2 rounded-md border border-ink-600 hover:bg-ink-800 inline-flex items-center gap-1"
                >
                  <Upload size={11} />
                  {real ? 'Replace real numbers' : 'Use real numbers'}
                </button>
                <button onClick={() => setPaste('')} className="text-fog-400 hover:text-fog-200">
                  or paste
                </button>
                {cal.k !== 1 && (
                  <button
                    onClick={() => cal.set({ k: 1, fits: 0 })}
                    className="ml-auto text-fog-500 hover:text-coral-400"
                    title="Go back to the default model"
                  >
                    Reset calibration
                  </button>
                )}
              </div>
            ) : (
              <div className="mt-2">
                <textarea
                  autoFocus
                  value={paste}
                  onChange={e => setPaste(e.target.value)}
                  rows={4}
                  placeholder={'Video position (%),Absolute audience retention (%)\n0,100\n10,72\n…'}
                  className="w-full rounded-md bg-ink-900 border border-ink-700 p-2 font-mono text-[11px] text-fog-200"
                />
                <div className="mt-1 flex gap-2">
                  <button
                    onClick={() => applyReal(paste)}
                    className="h-7 px-2.5 rounded-md bg-accent-400 text-ink-950 text-[11.5px] font-semibold"
                  >
                    Use these
                  </button>
                  <button onClick={() => setPaste(null)} className="h-7 px-2 text-[11.5px] text-fog-400">
                    Cancel
                  </button>
                </div>
              </div>
            )}
            <p className="mt-1 text-[10.5px] text-fog-500 leading-snug">
              From YouTube Studio: Analytics › Engagement › Audience retention › export, for this video once
              it’s published. It’s drawn over the estimate and tunes the model for your next videos. Kept in
              this browser.
            </p>

            {ret.dips.length ? (
              <>
                <p className="eyebrow text-fog-500 mt-3 mb-1.5">Where people are likely to leave</p>
                <div className="grid gap-1">
                  {ret.dips.map(dp => (
                    <div
                      key={dp.a}
                      className="flex items-center gap-2 rounded-lg border border-ink-700 px-2 py-1.5"
                    >
                      <span className="w-1.5 self-stretch rounded-full bg-coral-500/70" />
                      <span className="flex-1 min-w-0">
                        <span className="block font-mono text-[11.5px] text-fog-300">
                          {ts(dp.a)}–{ts(dp.b)}{' '}
                          <span className="font-sans text-fog-500">
                            · {REASON[dp.reason]} · −{dp.lost}%
                          </span>
                        </span>
                        <span className="block text-[11.5px] text-fog-500 leading-snug">{dp.why}</span>
                      </span>
                      <button
                        onClick={() => play(dp.a, dp.b)}
                        aria-label={`Play ${ts(dp.a)} to ${ts(dp.b)}`}
                        title="Play it"
                        className="w-7 h-7 grid place-items-center rounded-md text-fog-400 hover:text-fog-100 hover:bg-ink-750"
                      >
                        <Play size={12} fill="currentColor" />
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => fix([dp.fix])}
                        title={dp.fix}
                        className="h-7 px-2 rounded-md text-[11.5px] text-accent-300 hover:bg-accent-400/10 disabled:opacity-40"
                      >
                        Fix
                      </button>
                    </div>
                  ))}
                </div>
                {ret.dips.length > 1 && (
                  <button
                    disabled={busy}
                    onClick={() => fix(ret.dips.map(dp => dp.fix))}
                    className="mt-2.5 w-full h-8 rounded-md bg-accent-400 hover:bg-accent-300 text-ink-950 text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
                  >
                    <Wand2 size={13} />
                    Fix all with AI
                  </button>
                )}
              </>
            ) : (
              <p className="mt-3 text-[12.5px] text-fog-400">
                No sharp dips. The curve only falls at the usual rate.
              </p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
