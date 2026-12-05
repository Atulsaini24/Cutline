/* The viewer drop-off curve: an estimate of how many viewers are still watching at each moment, drawn from
   the edit as it stands (hook, pacing, how often the picture changes). The dips are a click from playing or
   being fixed by the AI. Labelled as an estimate everywhere, since it is a model and not real analytics. */
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Play, TrendingDown, Wand2 } from 'lucide-react'
import clsx from 'clsx'
import { useEditor, usePlayback } from '../../store/editor'
import type { Retention } from '../../../../shared/retention'

const ts = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const tone = (p: number) => (p >= 55 ? 'text-jade-400' : p >= 35 ? 'text-accent-300' : 'text-coral-500')
const REASON: Record<string, string> = { hook: 'Opening', drag: 'Slow', stale: 'Static' }

/** The faint curve drawn behind the ruler ticks, on the same scale as the timeline. */
export function RetentionLine({ ret, k, h }: { ret: Retention; k: number; h: number }) {
  if (ret.points.length < 2) return null
  const w = ret.points[ret.points.length - 1].t * k
  const y = (p: number) => 2 + (h - 4) * (1 - p / 100)
  const d = ret.points.map((p, i) => `${i ? 'L' : 'M'}${(p.t * k).toFixed(1)},${y(p.pct).toFixed(1)}`).join('')
  return (
    <svg aria-hidden className="absolute left-0 top-0 pointer-events-none" width={w} height={h}>
      {ret.dips.map(dp => <rect key={dp.a} x={dp.a * k} width={(dp.b - dp.a) * k} y={0} height={h} className="fill-coral-500/10" />)}
      <path d={`${d}L${w},${h}L0,${h}Z`} className="fill-sky-400/[.07]" />
      <path d={d} fill="none" strokeWidth={1.25} className="stroke-sky-400/50" />
    </svg>
  )
}

/** Keep the popover inside the window: as wide as fits (up to 330 px), shifted left if needed, and no taller than the room above. */
const popStyle = (el: HTMLElement | null) => {
  const r = el?.getBoundingClientRect(); const w = Math.min(330, innerWidth - 24)
  const left = r ? Math.min(0, innerWidth - 12 - w - r.left) : 0
  return { width: w, left: r ? Math.max(12 - r.left, left) : 0, maxHeight: Math.max(220, (r?.top ?? 600) - 48) }
}

export function RetentionButton({ ret }: { ret: Retention }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const { send, busy, setMarks } = useEditor()
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    addEventListener('pointerdown', off); addEventListener('keydown', esc); return () => { removeEventListener('pointerdown', off); removeEventListener('keydown', esc) }
  }, [open])
  if (ret.points.length < 2) return null
  const dur = ret.points[ret.points.length - 1].t
  const W = 300, H = 90
  const x = (t: number) => (t / dur) * W, y = (p: number) => 4 + (H - 8) * (1 - p / 100)
  const d = ret.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.pct).toFixed(1)}`).join('')
  const play = (a: number, b: number) => { setMarks({ in: a, out: b }); const p = usePlayback.getState(); p.setT(Math.max(0, a - 500)); p.setPlaying(true) }
  const fix = (fixes: string[]) => { setOpen(false); send(fixes.length === 1 ? fixes[0] : `Fix these spots where viewers are likely to leave: ${fixes.join(' Also: ')}`) }
  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen(!open)} aria-expanded={open} title="Estimated viewers still watching at the end"
        className={clsx('h-7 pl-1.5 pr-2 rounded-md flex items-center gap-1.5 text-[12px] transition-colors hover:bg-ink-800', open && 'bg-ink-750')}>
        <TrendingDown size={14} className={tone(ret.end)} />
        <span className="text-fog-400 max-sm:hidden">Viewers</span>
        <motion.span key={Math.round(ret.end)} initial={{ y: -6, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className={clsx('font-mono font-medium tabular-nums', tone(ret.end))}>{Math.round(ret.end)}%</motion.span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: 6, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: .15 }}
            style={popStyle(box.current)}
            className="absolute bottom-9 z-50 overflow-y-auto overscroll-contain rounded-xl border border-ink-600 bg-ink-850 p-3.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,.9)]">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-[13.5px] font-medium text-fog-100">Viewer drop-off</p>
              <span className="text-[10.5px] uppercase tracking-wide text-fog-500 border border-ink-600 rounded px-1.5">Estimate</span>
            </div>
            <p className="text-[11.5px] leading-snug text-fog-500 mt-0.5">About <span className={clsx('font-mono', tone(ret.end))}>{Math.round(ret.end)}%</span> might still be watching at the end (average {ret.avg}%). Modelled from your hook, pacing and how often the picture changes, not from real analytics.</p>
            <svg viewBox={`0 0 ${W} ${H}`} className="mt-2.5 w-full h-[90px] rounded-md bg-ink-900 cursor-pointer" role="img" aria-label={`Estimated retention curve ending at ${Math.round(ret.end)} percent`}
              onClick={e => { const r = (e.currentTarget as SVGElement).getBoundingClientRect(); const t = ((e.clientX - r.left) / r.width) * dur; usePlayback.getState().setT(Math.max(0, Math.min(dur, t))) }}>
              {[25, 50, 75].map(p => <line key={p} x1={0} x2={W} y1={y(p)} y2={y(p)} className="stroke-ink-700" strokeDasharray="2 3" />)}
              {ret.dips.map(dp => <rect key={dp.a} x={x(dp.a)} width={Math.max(2, x(dp.b) - x(dp.a))} y={0} height={H} className="fill-coral-500/15" />)}
              <path d={`${d}L${W},${H}L0,${H}Z`} className="fill-sky-400/10" />
              <path d={d} fill="none" strokeWidth={1.75} className="stroke-sky-400" />
            </svg>
            <div className="flex justify-between font-mono text-[10px] text-fog-500 mt-0.5"><span>0:00</span><span>{ts(dur)}</span></div>
            {ret.dips.length ? <>
              <p className="eyebrow text-fog-500 mt-3 mb-1.5">Where people are likely to leave</p>
              <div className="grid gap-1">
                {ret.dips.map(dp => (
                  <div key={dp.a} className="flex items-center gap-2 rounded-lg border border-ink-700 px-2 py-1.5">
                    <span className="w-1.5 self-stretch rounded-full bg-coral-500/70" />
                    <span className="flex-1 min-w-0">
                      <span className="block font-mono text-[11.5px] text-fog-300">{ts(dp.a)}–{ts(dp.b)} <span className="font-sans text-fog-500">· {REASON[dp.reason]} · −{dp.lost}%</span></span>
                      <span className="block text-[11.5px] text-fog-500 leading-snug">{dp.why}</span>
                    </span>
                    <button onClick={() => play(dp.a, dp.b)} aria-label={`Play ${ts(dp.a)} to ${ts(dp.b)}`} title="Play it" className="w-7 h-7 grid place-items-center rounded-md text-fog-400 hover:text-fog-100 hover:bg-ink-750"><Play size={12} fill="currentColor" /></button>
                    <button disabled={busy} onClick={() => fix([dp.fix])} title={dp.fix} className="h-7 px-2 rounded-md text-[11.5px] text-accent-300 hover:bg-accent-400/10 disabled:opacity-40">Fix</button>
                  </div>
                ))}
              </div>
              {ret.dips.length > 1 && <button disabled={busy} onClick={() => fix(ret.dips.map(dp => dp.fix))} className="mt-2.5 w-full h-8 rounded-md bg-accent-400 hover:bg-accent-300 text-ink-950 text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"><Wand2 size={13} />Fix all with AI</button>}
            </> : <p className="mt-3 text-[12.5px] text-fog-400">No sharp dips. The curve only falls at the usual rate.</p>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
