/* What the AI can do, what it can't, and what's worth doing next on this video.
   Suggestions come from the edit as it stands (fillers left, slow spots, no transitions yet...), and the
   ones marked with a bolt are understood instantly, without waiting for the AI. */
import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Ban,
  Blend,
  Captions,
  ChevronDown,
  Film,
  Hand,
  MessageCircleQuestion,
  Music,
  Scissors,
  Sparkle,
  Type,
  Zap,
} from 'lucide-react'
import clsx from 'clsx'
import { useEditor } from '../../store/editor'
import { INDEX, SENTS, WORDS, isSample } from '../../lib/sample'
import { keptIn } from '../../lib/timeline'
import { pacing } from '../../../../shared/pacing'
import { quickPlan } from '../../../../shared/quick'

export const openPanel = (id: 'tx' | 'caps' | 'fx' | 'media' | 'hist') =>
  dispatchEvent(new CustomEvent('cutline:panel', { detail: id }))

interface Idea {
  text: string
  why?: string
}
function useIdeas(): Idea[] {
  const tl = useEditor(s => s.tl)
  const title = useEditor(s => s.title)
  return useMemo(() => {
    const out: Idea[] = []
    const kept = (ms: number) => keptIn(tl.v1, ms)
    const fillers = WORDS.filter(w => w.filler && kept((w.s + w.e) / 2)).length
    const retakes = SENTS.filter(s => s.tag && s.w.some(w => kept((w.s + w.e) / 2))).length
    const pace = INDEX && INDEX.source !== 'segments' ? pacing(INDEX, tl.v1) : null
    if (retakes)
      out.push({ text: 'Remove the false starts and pre-roll chatter', why: `${retakes} still in` })
    if (fillers) out.push({ text: `Remove the ${fillers} filler words`, why: 'ums and uhs' })
    if (pace && pace.score < 85 && pace.spots.length)
      out.push({ text: 'Tighten the slow parts', why: `pace ${pace.score}` })
    if (!tl.fx?.transAll && !Object.keys(tl.fx?.trans ?? {}).length && tl.v1.length > 1)
      out.push({ text: 'Add soft dissolves at every cut', why: `${tl.v1.length - 1} cuts` })
    if (tl.cap.on && ['clean', 'boxed'].includes(tl.cap.style))
      out.push({ text: 'Pop captions with a yellow highlight', why: 'more energy' })
    if (!tl.fx?.look) out.push({ text: 'Give it a cinematic look' })
    if (!tl.texts?.length)
      out.push({
        text: `Add a title “${(title || 'My video')
          .split(/[,:–—-]/)[0]
          .trim()
          .slice(0, 40)}” at the start`,
      })
    if (isSample() && !tl.texts?.some(t => t.kind === 'lower'))
      out.push({ text: 'Add a lower third for Maya as the host' })
    if (!tl.audio?.studio) out.push({ text: 'Clean up the sound' })
    if (!tl.audio?.music) out.push({ text: 'Add chill lo-fi music under the voice' })
    if (!tl.shorts.length) out.push({ text: 'Make three Shorts' })
    if (!tl.markers.length) out.push({ text: 'Add chapters' })
    if (localStorage.getItem('cutline-brand')) out.unshift({ text: 'Apply my brand', why: 'saved look' })
    if (tl.v1.length > 1) out.push({ text: 'Check my edit', why: 'mistakes' })
    out.push({ text: 'Rate my hook', why: 'first 10 seconds' })
    out.push({ text: 'What would you cut?' })
    return out.slice(0, 9)
  }, [tl, title])
}

const CAN: { icon: JSX.Element; title: string; examples: string[] }[] = [
  {
    icon: <Scissors size={14} />,
    title: 'Cut and tighten',
    examples: [
      'Cut that',
      'Check my edit',
      'Undo the music but keep the cuts',
      'Remove the ums and uhs',
      'Cut the false starts',
      'Shorten every pause over 1 second',
      'Cut 0:20 to 0:35',
      'Remove every “basically”',
      'Keep it under 90 seconds',
    ],
  },
  {
    icon: <MessageCircleQuestion size={14} />,
    title: 'Ask about the video',
    examples: [
      'What is this video about?',
      'Where do they talk about the mic?',
      'When are they smiling on screen?',
      'What would you cut?',
      'Rate my hook',
      'Give me feedback on the opening',
    ],
  },
  {
    icon: <Captions size={14} />,
    title: 'Captions',
    examples: [
      'Pop captions in yellow',
      'Karaoke captions',
      'Neon captions at the top',
      'Captions in capitals, one word at a time',
      'Turn off captions',
    ],
  },
  {
    icon: <Blend size={14} />,
    title: 'Transitions and colour',
    examples: [
      'Add dissolves at every cut',
      'Zoom transitions',
      'Flash transitions',
      'Make it cinematic',
      'Warm colour look',
      'Black and white',
    ],
  },
  {
    icon: <Type size={14} />,
    title: 'Text on screen',
    examples: [
      'Add a title “Home studio on a budget” at the start',
      'Add a lower third for Maya as the host',
      'Add a callout for the best tip',
      'Apply my brand',
    ],
  },
  {
    icon: <Music size={14} />,
    title: 'Sound',
    examples: [
      'Clean up the sound',
      'Add chill lo-fi music',
      'Calm ambient music instead',
      'Make the music quieter',
      'Remove the music',
    ],
  },
  {
    icon: <Film size={14} />,
    title: 'Shorts, B-roll and publishing',
    examples: ['Make three Shorts', 'Add B-roll where it fits', 'Add chapters', 'Get it ready for YouTube'],
  },
]
const CANT: [string, string][] = [
  ['Generate new footage or images', 'Add B-roll from the library or stock search, or a title card'],
  ['Change what someone says in the audio, or clone a voice', 'Cut the line, or fix the caption text'],
  ['Remove a background or track objects', 'Reframe Shorts to the speaker automatically'],
  ['Mix several camera angles', 'One recording per project; cut between its moments'],
  ['Post straight to YouTube or TikTok', 'Export, copy the title and description kit, then upload'],
]
const DIY: { label: string; panel: 'tx' | 'caps' | 'fx' | 'media'; hint: string }[] = [
  { label: 'Edit by text', panel: 'tx', hint: 'Select words in the transcript and press Delete' },
  { label: 'Design captions', panel: 'caps', hint: 'Styles, colours, position, and fix any word' },
  { label: 'Transitions, looks, titles', panel: 'fx', hint: 'Pick per cut, or for the whole video' },
  { label: 'B-roll', panel: 'media', hint: 'Drop cutaways at the playhead' },
]

function Chip({
  text,
  why,
  onPick,
  disabled,
}: {
  text: string
  why?: string
  onPick: (t: string) => void
  disabled?: boolean
}) {
  const tl = useEditor(s => s.tl)
  const instant = useMemo(() => !!quickPlan(text, tl, { ix: INDEX }), [text, tl])
  return (
    <button
      disabled={disabled}
      onClick={() => onPick(text)}
      title={instant ? 'Instant: done without waiting for the AI' : 'Planned by the AI'}
      className="group inline-flex items-center gap-1.5 max-w-full rounded-full border border-ink-600 bg-ink-850 pl-2 pr-2.5 h-7 text-[12px] text-fog-200 hover:border-accent-400/60 hover:text-fog-100 transition-colors disabled:opacity-40"
    >
      {instant ? (
        <Zap size={11} className="text-lilac-400 shrink-0" fill="currentColor" />
      ) : (
        <Sparkle size={11} className="text-accent-400 shrink-0" />
      )}
      <span className="truncate">{text}</span>
      {why && <span className="text-fog-500 shrink-0">· {why}</span>}
    </button>
  )
}

export function AiGuide({
  onPick,
  busy,
  full = false,
}: {
  onPick: (t: string) => void
  busy: boolean
  full?: boolean
}) {
  const ideas = useIdeas()
  const [open, setOpen] = useState<number | null>(full ? 0 : null)
  const [all, setAll] = useState(full)
  return (
    <div className="grid gap-3">
      <div>
        <p className="eyebrow text-fog-500 mb-1.5">Suggested for this video</p>
        <div className="flex flex-wrap gap-1.5">
          {ideas.map(i => (
            <Chip key={i.text} text={i.text} why={i.why} onPick={onPick} disabled={busy} />
          ))}
        </div>
        <p className="mt-1.5 text-[11px] text-fog-500 flex items-center gap-1">
          <Zap size={10} className="text-lilac-400" fill="currentColor" />
          instant, no waiting<span className="mx-1">·</span>
          <Sparkle size={10} className="text-accent-400" />
          planned by the AI, shown before it’s applied
        </p>
      </div>
      {!all ? (
        <button
          onClick={() => setAll(true)}
          className="justify-self-start inline-flex items-center gap-1 text-[12px] text-accent-300 hover:text-accent-200"
        >
          See everything I can and can’t do
          <ChevronDown size={13} />
        </button>
      ) : (
        <>
          <div>
            <p className="eyebrow text-fog-500 mb-1.5">What I can do</p>
            <div className="grid gap-1">
              {CAN.map((c, i) => (
                <div key={c.title} className="rounded-lg border border-ink-700 bg-ink-850/60">
                  <button
                    onClick={() => setOpen(open === i ? null : i)}
                    aria-expanded={open === i}
                    className="w-full flex items-center gap-2 px-2.5 h-9 text-[12.5px] font-medium text-fog-100"
                  >
                    <span className="text-accent-300">{c.icon}</span>
                    {c.title}
                    <span className="ml-auto text-[11px] text-fog-500">{c.examples.length}</span>
                    <ChevronDown
                      size={13}
                      className={clsx('text-fog-500 transition-transform', open === i && 'rotate-180')}
                    />
                  </button>
                  <AnimatePresence initial={false}>
                    {open === i && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="overflow-hidden"
                      >
                        <div className="flex flex-wrap gap-1.5 px-2.5 pb-2.5">
                          {c.examples.map(e => (
                            <Chip key={e} text={e} onPick={onPick} disabled={busy} />
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              ))}
            </div>
          </div>
          <div>
            <p className="eyebrow text-fog-500 mb-1.5">What I can’t do yet</p>
            <ul className="grid gap-1">
              {CANT.map(([no, instead]) => (
                <li
                  key={no}
                  className="flex gap-2 rounded-lg border border-ink-700/70 px-2.5 py-1.5 text-[12px]"
                >
                  <Ban size={13} className="text-coral-400 shrink-0 mt-0.5" />
                  <span className="min-w-0">
                    <span className="text-fog-200">{no}</span>
                    <span className="block text-fog-500">Instead: {instead}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="eyebrow text-fog-500 mb-1.5 flex items-center gap-1.5">
              <Hand size={11} />
              Or do it yourself
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {DIY.map(d => (
                <button
                  key={d.label}
                  onClick={() => openPanel(d.panel)}
                  className="text-left rounded-lg border border-ink-700 px-2.5 py-2 hover:border-ink-500 hover:bg-ink-850"
                >
                  <span className="block text-[12px] font-medium text-fog-100">{d.label}</span>
                  <span className="block text-[11px] text-fog-500 leading-snug">{d.hint}</span>
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-fog-500">
              <b className="text-fog-300 font-medium">While watching:</b> press Alt+Space and say “cut that”
              to drop the line that just played.
            </p>
            <p className="mt-1 text-[11px] text-fog-500">
              On the timeline: <b className="text-fog-300 font-medium">S</b> splits, drag a clip’s edge to
              trim, right-click a clip for more, and click a cut to restore it or pick a transition.
            </p>
          </div>
        </>
      )}
    </div>
  )
}
