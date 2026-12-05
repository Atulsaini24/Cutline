/* Monitor chrome: the sequence switcher above the picture and the transport under it. */
import { motion } from 'framer-motion'
import { ChevronsLeft, ChevronsRight, Pause, Play, Repeat, SkipBack, SkipForward } from 'lucide-react'
import clsx from 'clsx'
import { useEditor, usePlayback } from '../../store/editor'
import { seqDur } from '../../lib/timeline'
import { fmt, fmtShort } from '../../lib/format'

export function SequenceBar() {
  const { tl, seq, setSeq } = useEditor()
  const pick = (id: string) => { setSeq(id); usePlayback.getState().setT(0) }
  const items = [{ id: 'main', label: 'Main edit', sub: '16:9' }, ...tl.shorts.map((s, i) => ({ id: s.id, label: `Short ${i + 1}`, sub: fmtShort(s.dur), title: s.title }))]
  return (
    <div className="flex items-center gap-1 min-w-0 overflow-x-auto [scrollbar-width:none]" role="tablist" aria-label="Sequence">
      {items.map(it => (
        <button key={it.id} role="tab" aria-selected={seq === it.id} title={'title' in it ? it.title : undefined} onClick={() => pick(it.id)}
          className={clsx('relative shrink-0 h-7 px-2.5 rounded-md text-[12.5px] font-medium flex items-center gap-1.5 transition-colors', seq === it.id ? 'text-fog-100' : 'text-fog-400 hover:text-fog-200 hover:bg-ink-800')}>
          {seq === it.id && <motion.span layoutId="seq-pill" className="absolute inset-0 rounded-md bg-ink-750 ring-1 ring-ink-600" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
          <span className={clsx('relative inline-block rounded-[2px] border', it.id === 'main' ? 'w-3.5 h-2.5' : 'w-2 h-3', seq === it.id ? 'border-accent-400' : 'border-fog-500')} />
          <span className="relative">{it.label}</span>
          <span className="relative font-mono text-[10.5px] text-fog-500">{it.sub}</span>
        </button>
      ))}
      {!tl.shorts.length && <span className="ml-1 text-[12px] text-fog-500 whitespace-nowrap">Ask the AI for Shorts and they appear here</span>}
    </div>
  )
}

export function Transport() {
  const playing = usePlayback(s => s.playing); const t = usePlayback(s => s.t); const rate = usePlayback(s => s.rate); const loop = usePlayback(s => s.loop)
  const { setPlaying, setT, setLoop, setRate } = usePlayback.getState()
  const dur = useEditor(s => seqDur(s.ranges()))
  const btn = 'w-8 h-8 grid place-items-center rounded-md text-fog-300 hover:text-fog-100 hover:bg-ink-800 transition-colors'
  return (
    <div className="flex items-center gap-3">
      <div className="flex-1 min-w-0 flex items-center gap-2 font-mono text-[12px] whitespace-nowrap">
        <span className="text-fog-100 tabular-nums text-[14px] tracking-tight">{fmt(t)}</span>
        <span className="hidden sm:inline text-fog-500">/ {fmt(dur)}</span>
        {rate !== 1 && <span className="rounded bg-accent-400/15 px-1.5 text-accent-300">{rate}×</span>}
      </div>
      <div className="flex items-center gap-0.5">
        <button className={btn} aria-label="Back to start (Home)" title="Back to start (Home)" onClick={() => setT(0)}><SkipBack size={15} /></button>
        <button className={clsx(btn, 'max-sm:hidden')} aria-label="Back 3 seconds (J)" title="Back 3 seconds (J)" onClick={() => setT(Math.max(0, t - 3000))}><ChevronsLeft size={17} /></button>
        <motion.button whileTap={{ scale: .9 }} onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause (Space)' : 'Play (Space)'}
          className="mx-1 w-10 h-10 rounded-full bg-fog-100 text-ink-950 grid place-items-center hover:bg-white shadow-[0_0_0_4px_rgba(243,234,219,.08)]">
          {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" className="ml-0.5" />}
        </motion.button>
        <button className={clsx(btn, 'max-sm:hidden')} aria-label="Forward 3 seconds" title="Forward 3 seconds" onClick={() => setT(Math.min(dur, t + 3000))}><ChevronsRight size={17} /></button>
        <button className={btn} aria-label="To the end (End)" title="To the end (End)" onClick={() => setT(dur)}><SkipForward size={15} /></button>
      </div>
      <div className="flex-1 min-w-0 flex items-center justify-end gap-1">
        <button className={clsx(btn, 'w-auto px-2 font-mono text-[11.5px] max-sm:hidden')} title="Playback speed (L speeds up)" onClick={() => setRate(rate >= 2 ? 1 : rate + .5)}>{rate}×</button>
        <button className={clsx(btn, loop && 'text-accent-300 bg-accent-400/10')} aria-pressed={loop} aria-label="Loop the marked range or selected clip" title="Loop the marked range or selected clip" onClick={() => setLoop(!loop)}><Repeat size={15} /></button>
      </div>
    </div>
  )
}
