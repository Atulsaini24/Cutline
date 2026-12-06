import { useEffect, useRef, useState } from 'react'
import { ReviewCard } from './ReviewCard'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ArrowDownUp,
  Camera,
  Gauge,
  ArrowUp,
  Lightbulb,
  X,
  Blend,
  Bookmark,
  Captions,
  Palette,
  Type,
  Check,
  Copy,
  Eye,
  EyeOff,
  Film,
  Hash,
  MapPin,
  Mic,
  Music,
  PenLine,
  Play,
  Send,
  ShieldCheck,
  Sparkle,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { toast } from 'sonner'
import clsx from 'clsx'
import { runStatus, useEditor, usePlayback, type ChatMsg } from '../../store/editor'
import { srcToTl, tlToSrc } from '../../lib/timeline'
import { BROLL, snippet } from '../../lib/sample'
import { MUSIC_LIBRARY } from '../../../../shared/sample'
import { lookInfo, transitionInfo } from '../../../../shared/fx'
import { type Plan, type PublishKit } from '../../lib/agent'
import { MicButton, speak, useVoice, VoiceOverlay } from './Voice'
import { AiGuide } from './AiGuide'
import { INDEX, STATS } from '../../lib/sample'
import { ChevronRight } from 'lucide-react'
import { fmt, fmtShort, secs } from '../../lib/format'
import { Button } from '../ui'
import { AGENT_LABEL, useSession } from '../../lib/session'
import { Info } from 'lucide-react'

const ease = [0.2, 0.8, 0.2, 1] as const

function Steps({ steps }: { steps: string[] }) {
  return (
    <ul className="grid gap-1.5 my-1">
      <AnimatePresence initial={false}>
        {steps.map((s, i) => (
          <motion.li
            key={s}
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            className="flex items-center gap-2 text-[13px] text-fog-300"
          >
            {i === steps.length - 1 ? (
              <span className="w-3.5 h-3.5 rounded-full border-2 border-accent-400 border-r-transparent animate-spin" />
            ) : (
              <motion.span
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                className="w-3.5 h-3.5 rounded-full bg-jade-500 grid place-items-center text-ink-900"
              >
                <Check size={9} strokeWidth={4} />
              </motion.span>
            )}
            {s}
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  )
}

const copy = (text: string, what: string) => {
  navigator.clipboard?.writeText(text).then(
    () => toast.success(`Copied ${what}`),
    () => toast.error('Copy failed'),
  )
}
/** mm:ss on the edited timeline, the way YouTube wants chapter times. */
const ytTime = (ms: number) => {
  const s = Math.floor(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor(s / 60) % 60
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

function Answer({ p }: { p: Plan }) {
  const jumpTo = useEditor(s => s.jumpTo)
  return (
    <>
      {p.answer && (
        <p className="text-[13.5px] leading-relaxed text-fog-200 whitespace-pre-line">{p.answer}</p>
      )}
      {!!p.moments?.length && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {p.moments.map(mo => (
            <button
              key={mo.at}
              onClick={() => jumpTo(mo.at)}
              title="Play from here"
              className="inline-flex items-center gap-1.5 max-w-full rounded-full border border-ink-600 bg-ink-850 pl-1.5 pr-2.5 h-7 text-[12px] text-fog-200 hover:border-accent-400/60 hover:text-fog-100 transition-colors"
            >
              <span className="w-5 h-5 rounded-full bg-accent-400/15 text-accent-300 grid place-items-center shrink-0">
                <MapPin size={11} />
              </span>
              <span className="font-mono text-[11px] text-fog-400">{ytTime(mo.at)}</span>
              <span className="truncate">{mo.label}</span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

function PublishCard({ kit }: { kit: PublishKit }) {
  const { tl, addChapters } = useEditor()
  const [pick, setPick] = useState(0)
  // chapter times follow the current edit; YouTube needs the first one at 0:00
  const chapters = kit.chapters
    .map((c, i) => ({ ...c, t: i === 0 ? 0 : srcToTl(tl.v1, c.at) }))
    .filter((c, i, a) => !i || c.t - a[i - 1].t >= 10000)
  const chText = chapters.map(c => `${ytTime(c.t)} ${c.label}`).join('\n')
  const all = [
    kit.titles[pick],
    '',
    kit.description,
    '',
    chapters.length >= 3 ? chText : '',
    '',
    kit.hashtags.join(' '),
  ]
    .filter((x, i, a) => x || (a[i - 1] && i < a.length - 1))
    .join('\n')
    .trim()
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className="mt-2.5 rounded-lg border border-ink-700 bg-[linear-gradient(160deg,#122327,#0A1719)] p-3.5"
    >
      <div className="flex items-center gap-2">
        <span className="w-6 h-6 rounded-md bg-jade-500/15 text-jade-400 grid place-items-center">
          <Send size={12} />
        </span>
        <h4 className="text-[14px] font-semibold">Ready to post</h4>
        <button
          onClick={() => copy(all, 'everything')}
          className="ml-auto inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-accent-400 text-ink-950 text-[12px] font-semibold hover:bg-accent-300"
        >
          <Copy size={12} />
          Copy all
        </button>
      </div>
      {kit.titles.length > 0 && (
        <div className="mt-3">
          <p className="eyebrow text-fog-500 mb-1.5">Title</p>
          <div className="grid gap-1">
            {kit.titles.map((t, i) => (
              <button
                key={t}
                onClick={() => setPick(i)}
                className={clsx(
                  'text-left rounded-md px-2.5 py-1.5 text-[13px] border transition-colors',
                  pick === i
                    ? 'border-accent-400/60 bg-accent-400/10 text-fog-100'
                    : 'border-ink-700 text-fog-300 hover:border-ink-600',
                )}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
      )}
      {kit.description && (
        <div className="mt-3">
          <div className="flex items-center justify-between mb-1.5">
            <p className="eyebrow text-fog-500">Description</p>
            <button
              onClick={() => copy(kit.description, 'the description')}
              className="text-fog-500 hover:text-fog-100"
              aria-label="Copy description"
            >
              <Copy size={12} />
            </button>
          </div>
          <p className="text-[12.5px] leading-relaxed text-fog-300">{kit.description}</p>
        </div>
      )}
      {chapters.length > 0 && (
        <div className="mt-3">
          <div className="flex items-center justify-between mb-1.5">
            <p className="eyebrow text-fog-500">
              Chapters{' '}
              <span className="normal-case tracking-normal text-fog-600">
                · times match your current edit
              </span>
            </p>
            <span className="flex gap-2">
              <button
                onClick={() => addChapters(kit.chapters)}
                className="text-[11.5px] text-accent-300 hover:text-accent-200"
              >
                Add to timeline
              </button>
              <button
                onClick={() => copy(chText, 'chapters')}
                className="text-fog-500 hover:text-fog-100"
                aria-label="Copy chapters"
              >
                <Copy size={12} />
              </button>
            </span>
          </div>
          <div className="grid gap-0.5 font-mono text-[12px]">
            {chapters.map(c => (
              <div key={c.at} className="flex gap-3 text-fog-300">
                <span className="text-accent-300 w-10">{ytTime(c.t)}</span>
                <span className="font-sans truncate">{c.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {kit.hashtags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {kit.hashtags.map(h => (
            <span
              key={h}
              className="inline-flex items-center rounded bg-ink-900/70 px-1.5 py-0.5 text-[11.5px] text-sky-400"
            >
              <Hash size={10} className="mr-0.5" />
              {h.replace('#', '')}
            </span>
          ))}
        </div>
      )}
    </motion.div>
  )
}

function Extras({ p }: { p: Plan }) {
  const x = p.extras
  if (!x) return null
  const jumpTo = useEditor(s => s.jumpTo)
  const rows: { icon: JSX.Element; text: string; at?: number }[] = []
  if (x.captions)
    rows.push({
      icon: <Captions size={13} />,
      text:
        x.captions.on === false
          ? 'Turn captions off'
          : `${x.captions.on ? 'Turn captions on' : 'Captions'}${x.captions.style ? `, ${x.captions.style} style` : ''}`,
    })
  if (x.audio?.studio !== undefined)
    rows.push({
      icon: <Sparkle size={13} />,
      text: x.audio.studio ? 'Studio sound on: cleaner, fuller, even voice' : 'Studio sound off',
    })
  if (x.audio?.music !== undefined)
    rows.push({
      icon: <Music size={13} />,
      text: x.audio.music
        ? `Music: ${MUSIC_LIBRARY.find(m => m.id === x.audio!.music)?.name ?? x.audio.music}, dips under speech`
        : 'Remove the music',
    })
  if (x.audio?.musicVol !== undefined)
    rows.push({ icon: <Music size={13} />, text: `Music level ${Math.round(x.audio.musicVol * 100)}%` })
  x.broll?.forEach(b =>
    rows.push({
      icon: <Film size={13} />,
      text: `${BROLL.find(a => a.id === b.asset)?.name ?? b.asset}: ${b.reason}`,
      at: b.at,
    }),
  )
  if (x.transitions)
    rows.push({
      icon: <Blend size={13} />,
      text: x.transitions.kind
        ? `${transitionInfo(x.transitions.kind)?.label} on every cut`
        : 'Plain cuts, no transitions',
    })
  if (x.look)
    rows.push({
      icon: <Palette size={13} />,
      text: x.look.look
        ? `${lookInfo(x.look.look)?.label} colour look: ${lookInfo(x.look.look)?.hint.toLowerCase()}`
        : 'Original colours',
    })
  if (x.captionLook)
    rows.push({
      icon: <Captions size={13} />,
      text: `Caption look: ${Object.entries(x.captionLook)
        .map(([k, v]) => CAP_KEY[k]?.(v) ?? k)
        .join(', ')}`,
    })
  x.texts?.forEach(t =>
    rows.push({
      icon: <Type size={13} />,
      text: `${t.kind === 'lower' ? 'Lower third' : t.kind === 'title' ? 'Title' : 'Callout'}: “${t.text}”${t.sub ? ` · ${t.sub}` : ''}`,
      at: t.at,
    }),
  )
  if (x.arrange?.order?.length)
    rows.push({
      icon: <ArrowDownUp size={13} />,
      text: `New clip order: ${x.arrange.order.length} clips moved into place`,
    })
  x.arrange?.speeds?.forEach(r =>
    rows.push({
      icon: <Gauge size={13} />,
      text: `${r.speed}× speed${r.speed < 1 ? ' (slow motion)' : ''}`,
      at: r.s,
    }),
  )
  if (x.cams) rows.push({ icon: <Camera size={13} />, text: x.cams.why })
  x.chapters?.forEach(c => rows.push({ icon: <Bookmark size={13} />, text: `Chapter: ${c.label}`, at: c.at }))
  return (
    <div className="mt-2 grid gap-0.5">
      {rows.map((r, i) => (
        <motion.button
          key={i}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15 + i * 0.05 }}
          onClick={() => r.at !== undefined && jumpTo(r.at)}
          className="flex items-center gap-2.5 rounded-md px-2 py-1.5 bg-ink-850/70 text-[12.5px] text-left text-fog-200 hover:bg-ink-750"
        >
          <span className="text-sky-400 shrink-0">{r.icon}</span>
          <span className="flex-1 min-w-0 truncate">{r.text}</span>
          {r.at !== undefined && <span className="font-mono text-[11px] text-fog-500">{ytTime(r.at)}</span>}
        </motion.button>
      ))}
    </div>
  )
}
const extraCount = (p: Plan) =>
  (p.extras?.captions
    ? (p.extras.captions.on !== undefined ? 1 : 0) + (p.extras.captions.style ? 1 : 0)
    : 0) +
  (p.extras?.broll?.length ?? 0) +
  (p.extras?.chapters?.length ?? 0) +
  (p.extras?.audio ? 1 : 0) +
  (p.extras?.transitions ? 1 : 0) +
  (p.extras?.look ? 1 : 0) +
  (p.extras?.captionLook ? 1 : 0) +
  (p.extras?.texts?.length ?? 0) +
  (p.extras?.arrange?.order?.length ? 1 : 0) +
  (p.extras?.arrange?.speeds?.length ?? 0) +
  (p.extras?.cams ? 1 : 0)
const CAP_KEY: Record<string, (v: unknown) => string> = {
  color: v => `colour ${v}`,
  accent: v => `highlight ${v}`,
  pos: v => `at the ${v}`,
  size: v => (v === 'L' ? 'bigger' : v === 'S' ? 'smaller' : 'medium size'),
  upper: v => (v ? 'capitals' : 'normal case'),
  box: v => (v ? 'background box' : 'no box'),
  chunk: v => (v ? `${v} word${v === 1 ? '' : 's'} at a time` : 'full lines'),
  anim: v => `${v} animation`,
  font: v => `${v} font`,
}

function PlanCard({ m }: { m: ChatMsg }) {
  const {
    log,
    cursor,
    reverted,
    applyPlan,
    discardPlan,
    togglePreview,
    revertRun,
    hlRun,
    setHlRun,
    setSeq,
    togglePlanItem,
    tl,
  } = useEditor()
  const [open, setOpen] = useState<string | null>(null)
  const jump = (s: number) => {
    setSeq('main')
    const p = usePlayback.getState()
    p.setT(Math.max(0, srcToTl(tl.v1, s) - 1500))
    p.setPlaying(true)
  }
  const p = m.plan!
  const status = m.kind === 'run' ? runStatus(log, cursor, reverted, m.runId!) : null
  const onCount = p.items.filter(x => x.on !== false).length
  const edits = onCount + (p.shorts.length ? 1 : 0) + extraCount(p)
  const checks = p.total + (p.shorts.length ? 1 : 0) + extraCount(p)
  const tone =
    m.kind === 'plan'
      ? 'border-l-accent-400'
      : status === 'applied'
        ? 'border-l-jade-400'
        : 'border-l-ink-600'
  const title =
    m.kind === 'plan'
      ? 'Proposed edit'
      : m.kind === 'discarded'
        ? 'Plan discarded'
        : `Run ${m.runN} ${status}`
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease }}
      className={clsx(
        'rounded-lg border border-ink-700 border-l-[3px] bg-ink-850 p-3.5 mt-1',
        tone,
        m.kind === 'discarded' && 'opacity-60',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[14px] font-semibold">
          {title}
          {m.provider && m.kind === 'plan' && (
            <span
              title={
                m.provider === 'rules' || m.provider === 'demo'
                  ? 'Made by the built-in rule planner'
                  : `Planned by ${AGENT_LABEL[m.provider] ?? m.provider}`
              }
              className={clsx(
                'ml-2 align-middle rounded px-1.5 py-px text-[10.5px] font-medium',
                m.provider === 'rules' || m.provider === 'demo'
                  ? 'bg-ink-700 text-fog-300'
                  : 'bg-accent-500/15 text-accent-300',
              )}
            >
              {AGENT_LABEL[m.provider] ?? m.provider}
            </span>
          )}
        </h4>
        {m.kind === 'plan' && p.total > 0 && (
          <span className="text-[12px] text-accent-300 font-semibold">
            −{secs(p.items.filter(x => x.on !== false).reduce((a, x) => a + x.e - x.s, 0))}
          </span>
        )}
      </div>
      <p className="mt-1.5 text-[13px] leading-relaxed text-fog-300">{p.summary}</p>
      {(p.answer || p.moments?.length) && (
        <div className="mt-2">
          <Answer p={p} />
        </div>
      )}
      {p.note && m.kind === 'plan' && (
        <div className="mt-2 flex gap-2 rounded-lg bg-ink-850/80 px-2.5 py-2 text-[12px] leading-relaxed text-fog-400">
          <Info size={14} className="shrink-0 mt-px text-sky-400" />
          <span>{p.note}</span>
        </div>
      )}
      {p.groups.length > 0 && (
        <div className="mt-3 grid gap-1">
          {p.groups.map((g, i) => (
            <motion.div
              key={g.name}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 + i * 0.07 }}
              className="rounded-md bg-ink-850/70"
            >
              <button
                onClick={() => setOpen(open === g.name ? null : g.name)}
                className="w-full grid grid-cols-[14px_1fr_auto_auto] items-center gap-2 text-[13px] px-2 py-1.5 text-left"
              >
                <motion.span animate={{ rotate: open === g.name ? 90 : 0 }}>
                  <ChevronRight size={13} className="text-fog-400" />
                </motion.span>
                <span>{g.name}</span>
                <span className="text-fog-400">
                  {g.items.filter(x => x.on !== false).length}/{g.items.length}
                </span>
                <span className="text-fog-400 w-14 text-right">−{secs(g.ms)}</span>
              </button>
              <AnimatePresence initial={false}>
                {open === g.name && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="px-2 pb-2 grid gap-0.5 max-h-48 overflow-y-auto">
                      {g.items.map(it => {
                        const idx = p.items.findIndex(x => x.s === it.s && x.e === it.e)
                        return (
                          <div
                            key={it.s}
                            className="flex items-center gap-2 text-[12.5px] rounded px-1.5 py-1 hover:bg-ink-750"
                          >
                            {m.kind === 'plan' && (
                              <input
                                type="checkbox"
                                checked={it.on !== false}
                                onChange={() => togglePlanItem(m.id, idx)}
                                className="accent-accent-400"
                                aria-label="Include this cut"
                              />
                            )}
                            <button
                              onClick={() => jump(it.s)}
                              className={clsx(
                                'flex-1 min-w-0 truncate text-left',
                                it.on === false && 'line-through text-fog-500',
                              )}
                              title="Play around this cut"
                            >
                              “{snippet(it.s, it.e)}”
                            </button>
                            <span className="text-fog-500 shrink-0">{secs(it.e - it.s)}</span>
                          </div>
                        )
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          ))}
        </div>
      )}
      {p.shorts.length > 0 && (
        <div className="mt-2 grid gap-1">
          {p.shorts.map((s, i) => (
            <motion.div
              key={s.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.25 + i * 0.07 }}
              className="flex items-center gap-2.5 rounded-md px-2 py-1.5 bg-ink-850/70 text-[13px]"
            >
              <span className="w-[14px] h-[24px] rounded-[3px] border border-fog-400/60 shrink-0" />
              <span className="flex-1 truncate">{s.title}</span>
              <span className="text-fog-400">{fmtShort(s.dur)}</span>
              {m.kind === 'run' && status === 'applied' && (
                <button
                  aria-label={`Watch ${s.title}`}
                  onClick={() => {
                    setSeq(s.id)
                    usePlayback.getState().setT(0)
                    usePlayback.getState().setPlaying(true)
                  }}
                  className="text-accent-300 hover:text-accent-200"
                >
                  <Play size={14} fill="currentColor" />
                </button>
              )}
            </motion.div>
          ))}
        </div>
      )}
      <Extras p={p} />
      {p.publish && <PublishCard kit={p.publish} />}
      {m.kind === 'plan' && (
        <>
          <div className="mt-3 flex gap-2 text-[12px] text-fog-400">
            <ShieldCheck size={15} className="text-jade-400 shrink-0 mt-px" />
            <span>
              {checks} of {checks} edits pass checks against the current timeline.
              {p.adjusted
                ? ` ${p.adjusted} proposal${p.adjusted > 1 ? 's were' : ' was'} repaired after failing a check.`
                : ''}{' '}
              {p.total > 0 ? ' Open a group to untick cuts you want to keep.' : ''}
            </span>
          </div>
          <div className="mt-3 flex items-center gap-2 flex-wrap">
            <Button size="sm" variant="agent" onClick={() => applyPlan(m.id)}>
              Apply {edits} edits
            </Button>
            <Button size="sm" variant="ghost" onClick={() => discardPlan(m.id)}>
              Discard
            </Button>
            {p.total > 0 && (
              <button
                onClick={() => togglePreview(m.id)}
                className="ml-auto inline-flex items-center gap-1.5 text-[12px] text-fog-400 hover:text-fog-100"
              >
                {m.preview ? <Eye size={14} /> : <EyeOff size={14} />}
                {m.preview ? 'Shown on timeline' : 'Hidden'}
              </button>
            )}
          </div>
        </>
      )}
      {m.kind === 'run' && status === 'applied' && (
        <div className="mt-3 flex gap-2 flex-wrap">
          <Button
            size="sm"
            variant={hlRun === m.runId ? 'agent' : 'secondary'}
            onClick={() => {
              setSeq('main')
              setHlRun(hlRun === m.runId ? null : m.runId!)
            }}
          >
            {hlRun === m.runId ? 'Hide changes' : 'Show changes'}
          </Button>
          <Button size="sm" variant="ghost" icon={<Undo2 size={14} />} onClick={() => revertRun(m.runId!)}>
            Revert run
          </Button>
        </div>
      )}
      {m.kind === 'run' && status === 'undone' && (
        <p className="mt-2 text-[12.5px] text-fog-400">Undone. Redo brings it back.</p>
      )}
      {m.kind === 'run' && status === 'reverted' && (
        <p className="mt-2 text-[12.5px] text-fog-400">
          Reverted. The timeline is back to how it was before this run; your later edits are kept.
        </p>
      )}
    </motion.div>
  )
}

function AiChip() {
  const { ai, mode, serverUp } = useSession()
  const real = serverUp && ai?.agent.configured
  const label = real ? ai!.agent.label : 'Built-in planner'
  const tip = real
    ? `Planning with ${ai!.agent.label}${ai!.agent.model ? ` (${ai!.agent.model})` : ''}${mode !== 'online' ? ', on the demo episode' : ''}. Every edit is still checked before it reaches the timeline.`
    : serverUp
      ? 'Using the built-in planner. Connect a free AI in Settings to handle any instruction.'
      : 'The server isn’t running, so the built-in planner runs in your browser.'
  return (
    <a
      href="#/settings"
      title={tip}
      className="inline-flex items-center gap-1.5 h-6 px-2 rounded-full border border-ink-700 bg-ink-850 text-[11px] text-fog-400 hover:text-fog-100 hover:border-ink-600 transition-colors"
    >
      <span className={clsx('w-1.5 h-1.5 rounded-full', real ? 'bg-jade-400' : 'bg-fog-500')} />
      {label}
    </a>
  )
}

const READ_KEY = 'cutline-read-aloud'

export default function AgentPanel() {
  const { chat, busy, send } = useEditor()
  const smart = useSession(s => s.serverUp && !!s.ai?.agent.configured)
  const [text, setText] = useState('')
  const [guide, setGuide] = useState(false)
  const [readAloud, setReadAloud] = useState(() => localStorage.getItem(READ_KEY) !== 'off')
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' })
  }, [chat])
  // "cut that" means what was on screen when you started talking, not where the playhead is a few seconds later
  const spokeAt = useRef<number | null>(null)
  const submit = (t: string, voice = false) => {
    if (!t.trim() || busy) return
    send(t, { voice, at: voice && spokeAt.current !== null ? spokeAt.current : undefined })
    setText('')
  }
  const voice = useVoice(t => submit(t, true), 'Maya, Dev, Shorts, B-roll, captions, cut that')
  useEffect(() => {
    if (voice.phase === 'listening')
      spokeAt.current = tlToSrc(useEditor.getState().ranges(), usePlayback.getState().t)
  }, [voice.phase])
  // after a spoken request, read the reply aloud
  const lastSpoken = useRef<string | null>(null)
  useEffect(() => {
    const last = chat[chat.length - 1],
      ask = chat[chat.length - 2]
    if (
      !readAloud ||
      !last ||
      last.role !== 'agent' ||
      !ask?.voice ||
      last.kind === 'working' ||
      lastSpoken.current === last.id
    )
      return
    lastSpoken.current = last.id
    speak(last.plan ? (last.plan.answer ?? last.plan.summary) : (last.text ?? ''))
  }, [chat, readAloud])
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.altKey && e.code === 'Space') {
        e.preventDefault()
        voice.start()
      }
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [voice.start])

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="h-11 shrink-0 flex items-center gap-2.5 px-4 border-b border-ink-700">
        <span className="relative w-6 h-6 shrink-0 rounded-md bg-accent-400/15 text-accent-300 grid place-items-center">
          <PenLine size={13} />
          {busy && (
            <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-accent-400 ring-2 ring-ink-900 animate-pulse" />
          )}
        </span>
        <AnimatePresence mode="wait">
          <motion.span
            key={String(busy)}
            initial={{ opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="eyebrow text-fog-300"
          >
            {busy ? 'Planning your edit…' : 'Edit with AI'}
          </motion.span>
        </AnimatePresence>
        <span className="ml-auto flex items-center gap-1.5">
          {voice.supported && (
            <button
              onClick={() => {
                const v = !readAloud
                setReadAloud(v)
                localStorage.setItem(READ_KEY, v ? 'on' : 'off')
                if (!v) speechSynthesis?.cancel()
              }}
              aria-pressed={readAloud}
              title={readAloud ? 'Replies to spoken requests are read aloud' : 'Replies are not read aloud'}
              className="w-6 h-6 grid place-items-center rounded-md text-fog-500 hover:text-fog-100"
            >
              {readAloud ? <Volume2 size={13} /> : <VolumeX size={13} />}
            </button>
          )}
          {chat.length > 0 && (
            <button
              onClick={() => setGuide(!guide)}
              aria-pressed={guide}
              title="What can I ask? Ideas for this video"
              className={clsx(
                'h-6 px-2 rounded-full inline-flex items-center gap-1 text-[11px] border transition-colors',
                guide
                  ? 'bg-accent-400 text-ink-950 border-accent-400'
                  : 'border-ink-700 text-fog-300 hover:text-fog-100 hover:border-ink-600',
              )}
            >
              <Lightbulb size={12} />
              Ideas
            </button>
          )}
          <AiChip />
        </span>
      </div>
      <div className="relative flex-1 min-h-0 flex flex-col">
        <AnimatePresence>
          {guide && chat.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="absolute inset-0 z-20 overflow-y-auto bg-ink-900 px-4 py-4"
            >
              <div className="flex items-center mb-3">
                <span className="text-[14px] font-semibold text-fog-100">What can I do for this video?</span>
                <button
                  onClick={() => setGuide(false)}
                  aria-label="Close ideas"
                  className="ml-auto w-7 h-7 grid place-items-center rounded-md text-fog-400 hover:text-fog-100 hover:bg-ink-750"
                >
                  <X size={15} />
                </button>
              </div>
              <AiGuide
                full
                busy={busy}
                onPick={t => {
                  setGuide(false)
                  submit(t)
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>
        <div ref={list} className="flex-1 min-h-0 overflow-y-auto px-4 py-4 grid content-start gap-4">
          <div className="rounded-lg border border-ink-700 bg-[linear-gradient(160deg,#122327,#0A1719)] p-4">
            <p className="font-serif text-[22px] leading-[1.15] text-fog-100">
              I’ve read the whole recording.
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5 font-mono text-[11px]">
              {(INDEX.source === 'segments'
                ? [
                    [STATS.lines, 'stretches'],
                    [STATS.pauses, 'long pauses'],
                  ]
                : [
                    [STATS.lines, 'lines'],
                    [STATS.speakers, 'speakers'],
                    [STATS.retakes, 'retakes'],
                    [STATS.fillers, 'fillers'],
                    [STATS.pauses, 'pauses'],
                  ]
              ).map(([n, l]) => (
                <span
                  key={l}
                  className="rounded border border-ink-600 bg-ink-900/60 px-1.5 py-0.5 text-fog-300"
                >
                  <b className="text-fog-100 font-medium">{n}</b> {l}
                </span>
              ))}
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-fog-400">
              {smart
                ? 'Ask me anything about it, or tell me what to change: cuts, captions, transitions, colour, titles, sound, Shorts and more.'
                : 'Tell me what to change.'}{' '}
              I’ll show a plan first, and everything I do lands as one run you can undo.
            </p>
            {voice.supported && (
              <p className="mt-2 flex items-center gap-1.5 text-[12px] text-fog-500">
                <Mic size={12} className="text-coral-500" />
                Or just say it: tap the mic
                <span className="max-md:hidden">
                  , or press <kbd className="font-mono text-fog-300">Alt</kbd>+
                  <kbd className="font-mono text-fog-300">Space</kbd>
                </span>
                .
              </p>
            )}
          </div>
          {!chat.length && <AiGuide busy={busy} onPick={t => submit(t)} />}
          <AnimatePresence initial={false}>
            {chat.map(m =>
              m.role === 'user' ? (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease }}
                  className="justify-self-end max-w-[88%] rounded-lg rounded-br-sm bg-ink-750 border border-ink-600 text-fog-100 px-3 py-2 text-[13.5px]"
                >
                  {m.voice && (
                    <Mic size={11} className="inline mr-1.5 -mt-0.5 text-coral-500" aria-label="Spoken" />
                  )}
                  {m.text}
                </motion.div>
              ) : (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease }}
                >
                  {m.kind === 'text' && (
                    <p className="text-[13.5px] leading-relaxed text-fog-200">{m.text}</p>
                  )}
                  {m.kind === 'working' && <Steps steps={m.steps ?? []} />}
                  {m.kind === 'answer' && m.plan && (
                    <>
                      <Answer p={m.plan} />
                      {!m.plan.answer && !m.plan.moments?.length && (
                        <p className="text-[13.5px] leading-relaxed text-fog-200">{m.plan.summary}</p>
                      )}
                      {m.plan.publish && <PublishCard kit={m.plan.publish} />}
                    </>
                  )}
                  {(m.kind === 'plan' || m.kind === 'run' || m.kind === 'discarded') && <PlanCard m={m} />}
                  {m.kind === 'review' && <ReviewCard m={m} />}
                </motion.div>
              ),
            )}
          </AnimatePresence>
        </div>
      </div>
      <div className="shrink-0 border-t border-ink-700 p-3 bg-ink-900">
        <div className="relative rounded-lg border border-ink-600 bg-ink-850 focus-within:border-accent-400 focus-within:ring-2 focus-within:ring-accent-400/20 transition">
          <VoiceOverlay voice={voice} />
          <textarea
            value={text}
            onChange={e => setText(e.target.value)}
            rows={2}
            placeholder={
              smart
                ? 'Ask or describe the edit, e.g. “where do they talk about the mic?”'
                : 'Describe the edit, e.g. “cut the long pauses and keep it under 3 minutes”'
            }
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                submit(text)
              }
            }}
            className="block w-full resize-none bg-transparent outline-none px-3 pt-2.5 text-[14px] leading-relaxed placeholder:text-fog-500 max-h-32 min-h-[52px]"
            style={{ fieldSizing: 'content' } as any}
          />
          <div className="flex items-center justify-between gap-2 px-2 pb-2">
            <span className="pl-1 text-[11px] text-fog-500">
              <span className="font-mono">⏎</span> to plan · <span className="font-mono">⇧⏎</span> new line
            </span>
            <span className="flex items-center gap-1.5">
              <MicButton voice={voice} disabled={busy} />
              <button
                aria-label="Plan edit"
                disabled={busy || !text.trim()}
                onClick={() => submit(text)}
                className="inline-flex items-center gap-1.5 h-8 pl-3 pr-2.5 rounded-md bg-accent-400 hover:bg-accent-300 text-ink-950 text-[12.5px] font-semibold disabled:opacity-35 transition-colors"
              >
                {smart ? 'Send' : 'Plan'} <ArrowUp size={14} strokeWidth={2.5} />
              </button>
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
