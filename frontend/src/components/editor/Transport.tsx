/* Monitor chrome: the sequence switcher above the picture and the transport under it. */
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AudioLines,
  ChevronsLeft,
  ChevronsRight,
  Music2,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume1,
} from 'lucide-react'
import clsx from 'clsx'
import { useEditor, usePlayback } from '../../store/editor'
import { seqDur } from '../../lib/timeline'
import { fmt, fmtShort } from '../../lib/format'
import { MUSIC_LIBRARY } from '../../../../shared/sample'
import { previewMusic } from '../../lib/audio'
import type { AudioMix } from '../../../../shared/timeline'

/** Studio sound and the music bed. Every change is an undoable edit, like any other. */
function AudioMenu() {
  const mix = useEditor(s => s.tl.audio) ?? { studio: false, music: null, musicVol: 0.5 }
  const commit = useEditor(s => s.commit)
  const [open, setOpen] = useState(false)
  const [vol, setVol] = useState(mix.musicVol)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => setVol(mix.musicVol), [mix.musicVol])
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) {
        setOpen(false)
        previewMusic(null)
      }
    }
    addEventListener('pointerdown', off)
    return () => removeEventListener('pointerdown', off)
  }, [open])
  const set = (p: Partial<AudioMix>, label: string) =>
    commit([{ type: 'setAudio', author: 'user', label, p }])
  const active = mix.studio || !!mix.music
  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label="Sound: Studio sound and music"
        title="Sound: Studio sound and music"
        className={clsx(
          'h-8 px-2 rounded-md flex items-center gap-1.5 text-[11.5px] transition-colors',
          active
            ? 'text-accent-300 bg-accent-400/10 hover:bg-accent-400/15'
            : 'text-fog-300 hover:text-fog-100 hover:bg-ink-800',
        )}
      >
        <AudioLines size={15} />
        <span className="max-md:hidden">
          {mix.studio && mix.music
            ? 'Studio + music'
            : mix.studio
              ? 'Studio sound'
              : mix.music
                ? 'Music'
                : 'Sound'}
        </span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.16 }}
            className="absolute bottom-full right-0 mb-2 z-40 w-[300px] rounded-xl border border-ink-600 bg-ink-850 shadow-[0_24px_60px_-20px_rgba(0,0,0,.9)] p-3"
          >
            <button
              onClick={() =>
                set({ studio: !mix.studio }, mix.studio ? 'Studio sound off' : 'Studio sound on')
              }
              aria-pressed={mix.studio}
              className={clsx(
                'w-full flex items-start gap-3 rounded-lg p-2.5 text-left border transition-colors',
                mix.studio ? 'border-accent-400/50 bg-accent-400/10' : 'border-ink-700 hover:border-ink-600',
              )}
            >
              <span
                className={clsx(
                  'mt-0.5 w-7 h-7 shrink-0 rounded-md grid place-items-center',
                  mix.studio ? 'bg-accent-400 text-ink-950' : 'bg-ink-750 text-fog-300',
                )}
              >
                <Sparkles size={14} />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] font-medium text-fog-100">Studio sound</span>
                <span className="block text-[11.5px] leading-snug text-fog-400">
                  Removes rumble and hiss, adds presence and evens out levels. Applied in the preview and the
                  export.
                </span>
              </span>
              <span
                className={clsx(
                  'mt-1 w-8 h-[18px] shrink-0 rounded-full p-0.5 transition-colors',
                  mix.studio ? 'bg-accent-400' : 'bg-ink-600',
                )}
              >
                <span
                  className={clsx(
                    'block w-[14px] h-[14px] rounded-full bg-white transition-transform',
                    mix.studio && 'translate-x-[14px]',
                  )}
                />
              </span>
            </button>
            <p className="eyebrow text-fog-500 mt-3 mb-1.5 px-0.5">
              Background music{' '}
              <span className="normal-case tracking-normal text-fog-600">· dips under speech</span>
            </p>
            <div className="grid gap-1">
              {[{ id: null, name: 'No music', desc: '' }, ...MUSIC_LIBRARY].map(m => (
                <div
                  key={m.id ?? 'none'}
                  className={clsx(
                    'flex items-center gap-2 rounded-lg border px-2 py-1.5 transition-colors',
                    mix.music === m.id
                      ? 'border-accent-400/50 bg-accent-400/10'
                      : 'border-ink-700 hover:border-ink-600',
                  )}
                >
                  <button
                    onClick={() => {
                      previewMusic(null)
                      if (mix.music !== m.id)
                        set({ music: m.id }, m.id ? `Music: ${m.name}` : 'Music removed')
                    }}
                    className="flex-1 min-w-0 flex items-center gap-2 text-left"
                  >
                    <span
                      className={clsx(
                        'w-3.5 h-3.5 rounded-full border-2 shrink-0',
                        mix.music === m.id
                          ? 'border-accent-400 bg-accent-400 shadow-[inset_0_0_0_2px_#0A1719]'
                          : 'border-fog-500',
                      )}
                    />
                    <span className="min-w-0">
                      <span className="block text-[12.5px] text-fog-100">{m.name}</span>
                      {m.desc && (
                        <span className="block text-[11px] text-fog-500 truncate">
                          {m.desc.split('.')[0]}
                        </span>
                      )}
                    </span>
                  </button>
                  {m.id && (
                    <button
                      onClick={() => previewMusic(m.id)}
                      aria-label={`Hear ${m.name}`}
                      title="Hear 6 seconds"
                      className="w-6 h-6 grid place-items-center rounded-md text-fog-400 hover:text-fog-100 hover:bg-ink-750"
                    >
                      <Play size={11} fill="currentColor" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {mix.music && (
              <label className="mt-3 flex items-center gap-2.5 px-0.5 text-[12px] text-fog-300">
                <Volume1 size={14} className="text-fog-500" />
                <span className="w-[70px]">Music level</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(vol * 100)}
                  onChange={e => setVol(Number(e.target.value) / 100)}
                  onPointerUp={() =>
                    vol !== mix.musicVol && set({ musicVol: vol }, `Music level ${Math.round(vol * 100)}%`)
                  }
                  onKeyUp={() =>
                    vol !== mix.musicVol && set({ musicVol: vol }, `Music level ${Math.round(vol * 100)}%`)
                  }
                  className="flex-1 accent-accent-400"
                  aria-label="Music level"
                />
                <span className="w-8 text-right font-mono text-fog-400">{Math.round(vol * 100)}</span>
              </label>
            )}
            <p className="mt-2.5 px-0.5 flex items-center gap-1.5 text-[11px] text-fog-500">
              <Music2 size={11} />
              Original music made for Cutline, free to use anywhere.
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

const arLabel = (ar: number) =>
  ([
    [16 / 9, '16:9'],
    [9 / 16, '9:16'],
    [1, '1:1'],
    [4 / 5, '4:5'],
    [4 / 3, '4:3'],
    [21 / 9, '21:9'],
  ].find(([x]) => Math.abs((x as number) - ar) < 0.03)?.[1] as string) ?? (ar > 1 ? 'Landscape' : 'Portrait')
export function SequenceBar() {
  const { tl, seq, setSeq } = useEditor()
  const ar = useEditor(s => (s.media.proxy && s.media.ar) || 16 / 9)
  const pick = (id: string) => {
    setSeq(id)
    usePlayback.getState().setT(0)
  }
  const items = [
    { id: 'main', label: 'Main edit', sub: arLabel(ar) },
    ...tl.shorts.map((s, i) => ({ id: s.id, label: `Short ${i + 1}`, sub: fmtShort(s.dur), title: s.title })),
  ]
  return (
    <div
      className="flex items-center gap-1 min-w-0 overflow-x-auto [scrollbar-width:none]"
      role="tablist"
      aria-label="Sequence"
    >
      {items.map(it => (
        <button
          key={it.id}
          role="tab"
          aria-selected={seq === it.id}
          title={'title' in it ? it.title : undefined}
          onClick={() => pick(it.id)}
          className={clsx(
            'relative shrink-0 h-7 px-2.5 rounded-md text-[12.5px] font-medium flex items-center gap-1.5 transition-colors',
            seq === it.id ? 'text-fog-100' : 'text-fog-400 hover:text-fog-200 hover:bg-ink-800',
          )}
        >
          {seq === it.id && (
            <motion.span
              layoutId="seq-pill"
              className="absolute inset-0 rounded-md bg-ink-750 ring-1 ring-ink-600"
              transition={{ type: 'spring', stiffness: 500, damping: 38 }}
            />
          )}
          <span
            className={clsx(
              'relative inline-block rounded-[2px] border',
              it.id === 'main' ? 'w-3.5 h-2.5' : 'w-2 h-3',
              seq === it.id ? 'border-accent-400' : 'border-fog-500',
            )}
          />
          <span className="relative">{it.label}</span>
          <span className="relative font-mono text-[10.5px] text-fog-500">{it.sub}</span>
        </button>
      ))}
      {!tl.shorts.length && (
        <span className="ml-1 text-[12px] text-fog-500 whitespace-nowrap">
          Ask the AI for Shorts and they appear here
        </span>
      )}
    </div>
  )
}

export function Transport() {
  const playing = usePlayback(s => s.playing)
  const t = usePlayback(s => s.t)
  const rate = usePlayback(s => s.rate)
  const loop = usePlayback(s => s.loop)
  const { setPlaying, setT, setLoop, setRate } = usePlayback.getState()
  const dur = useEditor(s => seqDur(s.ranges()))
  const btn =
    'w-8 h-8 grid place-items-center rounded-md text-fog-300 hover:text-fog-100 hover:bg-ink-800 transition-colors'
  return (
    <div className="flex items-center gap-3">
      <div className="flex-1 min-w-0 flex items-center gap-2 font-mono text-[12px] whitespace-nowrap">
        <span className="text-fog-100 tabular-nums text-[14px] tracking-tight">{fmt(t)}</span>
        <span className="hidden sm:inline text-fog-500">/ {fmt(dur)}</span>
        {rate !== 1 && <span className="rounded bg-accent-400/15 px-1.5 text-accent-300">{rate}×</span>}
      </div>
      <div className="flex items-center gap-0.5">
        <button
          className={btn}
          aria-label="Back to start (Home)"
          title="Back to start (Home)"
          onClick={() => setT(0)}
        >
          <SkipBack size={15} />
        </button>
        <button
          className={clsx(btn, 'max-sm:hidden')}
          aria-label="Back 3 seconds (J)"
          title="Back 3 seconds (J)"
          onClick={() => setT(Math.max(0, t - 3000))}
        >
          <ChevronsLeft size={17} />
        </button>
        <motion.button
          whileTap={{ scale: 0.9 }}
          onClick={() => setPlaying(!playing)}
          aria-label={playing ? 'Pause (Space)' : 'Play (Space)'}
          className="mx-1 w-10 h-10 rounded-full bg-fog-100 text-ink-950 grid place-items-center hover:bg-white shadow-[0_0_0_4px_rgba(243,234,219,.08)]"
        >
          {playing ? (
            <Pause size={16} fill="currentColor" />
          ) : (
            <Play size={16} fill="currentColor" className="ml-0.5" />
          )}
        </motion.button>
        <button
          className={clsx(btn, 'max-sm:hidden')}
          aria-label="Forward 3 seconds"
          title="Forward 3 seconds"
          onClick={() => setT(Math.min(dur, t + 3000))}
        >
          <ChevronsRight size={17} />
        </button>
        <button
          className={btn}
          aria-label="To the end (End)"
          title="To the end (End)"
          onClick={() => setT(dur)}
        >
          <SkipForward size={15} />
        </button>
      </div>
      <div className="flex-1 min-w-0 flex items-center justify-end gap-1">
        <AudioMenu />
        <button
          className={clsx(btn, 'w-auto px-2 font-mono text-[11.5px] max-sm:hidden')}
          title="Playback speed (L speeds up)"
          onClick={() => setRate(rate >= 2 ? 1 : rate + 0.5)}
        >
          {rate}×
        </button>
        <button
          className={clsx(btn, loop && 'text-accent-300 bg-accent-400/10')}
          aria-pressed={loop}
          aria-label="Loop the marked range or selected clip"
          title="Loop the marked range or selected clip"
          onClick={() => setLoop(!loop)}
        >
          <Repeat size={15} />
        </button>
      </div>
    </div>
  )
}
