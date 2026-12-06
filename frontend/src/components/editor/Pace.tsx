/* The pacing map: a heat band under the ruler (teal = tight, amber = drifting, red = slow) and a
   Pace score with the slow spots, each one a click away from playing or being fixed by the AI. */
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Gauge, Play, Wand2 } from 'lucide-react'
import clsx from 'clsx'
import { useEditor, usePlayback } from '../../store/editor'
import { tlToSrc, type Range } from '../../lib/timeline'
import type { Pacing } from '../../../../shared/pacing'

const ts = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
export const dragColor = (d: number) =>
  `hsl(${Math.round(168 - 158 * Math.min(1, d * 1.25))} 70% 52% / ${(0.3 + 0.7 * Math.min(1, d * 1.3)).toFixed(2)})`
const scoreTone = (s: number) => (s >= 85 ? 'text-jade-400' : s >= 65 ? 'text-accent-300' : 'text-coral-500')

/** The band along the bottom of the ruler. */
export function PaceBand({ pace, k }: { pace: Pacing; k: number }) {
  if (!pace.windows.length) return null
  return (
    <div aria-hidden className="absolute left-0 right-0 bottom-0 h-[4px] pointer-events-none">
      {pace.windows.map(w => (
        <span
          key={w.a}
          className="absolute top-0 bottom-0 transition-colors duration-500"
          style={{ left: w.a * k, width: Math.max(1, (w.b - w.a) * k - 1), background: dragColor(w.drag) }}
        />
      ))}
    </div>
  )
}

export function PaceButton({ pace, ranges }: { pace: Pacing; ranges: Range[] }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const { send, busy, setMarks } = useEditor()
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    addEventListener('pointerdown', off)
    return () => removeEventListener('pointerdown', off)
  }, [open])
  if (!pace.windows.length) return null
  // the AI reads source times, so slow spots are described in source time
  const src = (t: number) => ts(tlToSrc(ranges, t))
  const fix = (spots: Pacing['spots']) => {
    setOpen(false)
    send(
      spots.length === 1
        ? `Tighten the slow stretch from ${src(spots[0].a)} to ${src(spots[0].b)} (${spots[0].reasons.join(', ')}). Keep the meaning.`
        : `Tighten the slow parts: ${spots.map(s => `${src(s.a)}–${src(s.b)} (${s.reasons.join(', ')})`).join('; ')}. Keep the meaning.`,
    )
  }
  const play = (a: number, b: number) => {
    setMarks({ in: a, out: b })
    const p = usePlayback.getState()
    p.setT(Math.max(0, a - 500))
    p.setPlaying(true)
  }
  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title="Pacing: where viewers might drift off"
        className={clsx(
          'h-7 pl-1.5 pr-2 rounded-md flex items-center gap-1.5 text-[12px] transition-colors hover:bg-ink-800',
          open && 'bg-ink-750',
        )}
      >
        <Gauge size={14} className={scoreTone(pace.score)} />
        <span className="text-fog-400 max-sm:hidden">Pace</span>
        <motion.span
          key={pace.score}
          initial={{ y: -6, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          className={clsx('font-mono font-medium tabular-nums', scoreTone(pace.score))}
        >
          {pace.score}
        </motion.span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.15 }}
            className="absolute left-0 bottom-9 z-50 w-[330px] rounded-xl border border-ink-600 bg-ink-850 p-3.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,.9)]"
          >
            <div className="flex items-center gap-3">
              <div className="relative w-12 h-12 shrink-0">
                <svg viewBox="0 0 36 36" className="w-12 h-12 -rotate-90">
                  <circle
                    cx="18"
                    cy="18"
                    r="15"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    className="text-ink-700"
                  />
                  <motion.circle
                    cx="18"
                    cy="18"
                    r="15"
                    fill="none"
                    strokeWidth="3"
                    strokeLinecap="round"
                    stroke="currentColor"
                    className={scoreTone(pace.score)}
                    strokeDasharray="94.2"
                    initial={{ strokeDashoffset: 94.2 }}
                    animate={{ strokeDashoffset: 94.2 * (1 - pace.score / 100) }}
                    transition={{ duration: 0.8, ease: [0.2, 0.8, 0.2, 1] }}
                  />
                </svg>
                <span
                  className={clsx(
                    'absolute inset-0 grid place-items-center font-mono text-[14px] font-semibold',
                    scoreTone(pace.score),
                  )}
                >
                  {pace.score}
                </span>
              </div>
              <div className="min-w-0">
                <p className="text-[13.5px] font-medium text-fog-100">
                  {pace.score >= 85
                    ? 'Tight. Viewers will stay with this.'
                    : pace.score >= 65
                      ? 'Mostly moving, with a few slow patches.'
                      : 'This drags in places.'}
                </p>
                <p className="text-[11.5px] leading-snug text-fog-500">
                  Measured on your edit: silence, long pauses, fillers, false starts and slow talk. It updates
                  as you cut.
                </p>
              </div>
            </div>
            <div className="mt-3 flex h-2 rounded-full overflow-hidden bg-ink-900">
              {pace.windows.map(w => (
                <span
                  key={w.a}
                  className="h-full"
                  style={{ flex: w.b - w.a, background: dragColor(w.drag) }}
                />
              ))}
            </div>
            {pace.spots.length ? (
              <>
                <p className="eyebrow text-fog-500 mt-3.5 mb-1.5">Slow spots</p>
                <div className="grid gap-1">
                  {pace.spots.map(s => (
                    <div
                      key={s.a}
                      className="flex items-center gap-2 rounded-lg border border-ink-700 px-2 py-1.5"
                    >
                      <span
                        className="w-1.5 self-stretch rounded-full"
                        style={{ background: dragColor(s.drag) }}
                      />
                      <span className="flex-1 min-w-0">
                        <span className="block font-mono text-[11.5px] text-fog-300">
                          {ts(s.a)}–{ts(s.b)}
                        </span>
                        <span className="block text-[11.5px] text-fog-500 truncate">
                          {s.reasons.join(', ')}
                        </span>
                      </span>
                      <button
                        onClick={() => play(s.a, s.b)}
                        aria-label={`Play ${ts(s.a)} to ${ts(s.b)}`}
                        title="Play it"
                        className="w-7 h-7 grid place-items-center rounded-md text-fog-400 hover:text-fog-100 hover:bg-ink-750"
                      >
                        <Play size={12} fill="currentColor" />
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => fix([s])}
                        title="Ask the AI to tighten this"
                        className="h-7 px-2 rounded-md text-[11.5px] text-accent-300 hover:bg-accent-400/10 disabled:opacity-40"
                      >
                        Fix
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  disabled={busy}
                  onClick={() => fix(pace.spots)}
                  className="mt-2.5 w-full h-8 rounded-md bg-accent-400 hover:bg-accent-300 text-ink-950 text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
                >
                  <Wand2 size={13} />
                  Fix all slow spots with AI
                </button>
              </>
            ) : (
              <p className="mt-3 text-[12.5px] text-fog-400">No slow spots left.</p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
