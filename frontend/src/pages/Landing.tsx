import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, AudioLines, Captions, Check, History, MousePointerClick, Play, Scissors, ShieldCheck, Smartphone, Sparkles, Undo2, UploadCloud } from 'lucide-react'
import clsx from 'clsx'
import { Button } from '../components/ui'
import { MarketingLayout } from '../components/site'
import { frameCanvas } from '../lib/draw'
import { SENTS } from '../lib/sample'

/** Thumbnails drawn once from the sample episode's illustrated frames. */
function useThumbs(points: number[], w: number, h: number) {
  const [t] = useState(() => points.map(s => frameCanvas(s, w, h).toDataURL('image/jpeg', .85)))
  return t
}

function Section({ id, eyebrow, title, sub, children, className }: { id?: string; eyebrow?: string; title: string; sub?: string; children: React.ReactNode; className?: string }) {
  return (
    <section id={id} className={clsx('scroll-mt-16 px-5 md:px-8 py-20 md:py-28 max-w-[1160px] mx-auto', className)}>
      {eyebrow && <div className="eyebrow text-accent-300">{eyebrow}</div>}
      <h2 className="mt-3 text-[30px] md:text-[40px] font-semibold leading-[1.1] max-w-[22ch]">{title}</h2>
      {sub && <p className="mt-4 text-[16px] text-fog-400 max-w-[58ch] leading-relaxed">{sub}</p>}
      <div className="mt-12">{children}</div>
    </section>
  )
}

/* ============ Hero ============ */
function Hero() {
  const nav = useNavigate()
  return (
    <section className="relative overflow-hidden">
      <div aria-hidden className="absolute inset-0 bg-grid" />
      <div aria-hidden className="absolute left-1/2 -translate-x-1/2 top-[-240px] w-[900px] h-[500px] rounded-full bg-accent-500/15 blur-[120px]" />
      <div className="relative px-5 md:px-8 pt-20 md:pt-28 max-w-[1160px] mx-auto text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-ink-600 bg-ink-900 px-3 py-1 text-[13px] text-fog-300">
          <Sparkles size={13} className="text-accent-300" /> Free to run with Gemini, Groq or a local model
        </div>
        <h1 className="mt-6 mx-auto text-[40px] sm:text-[56px] md:text-[68px] font-semibold leading-[1.03] tracking-[-0.035em] max-w-[16ch]">
          Edit video by describing it.
        </h1>
        <p className="mt-5 mx-auto max-w-[56ch] text-[17px] md:text-[18px] leading-relaxed text-fog-300">
          Upload a long recording and type what you want. Cutline puts every suggested cut on a real timeline, where you can review it, change it, or undo it in one click.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Button size="lg" variant="agent" onClick={() => nav('/editor')}>Try the demo project <ArrowRight size={16} /></Button>
          <Button size="lg" variant="secondary" icon={<UploadCloud size={16} />} onClick={() => nav('/upload')}>Upload a video</Button>
        </div>
        <p className="mt-4 text-[13px] text-fog-500">No sign-up needed for the demo.</p>
      </div>
      <div className="relative px-5 md:px-8 mt-14 md:mt-16 max-w-[1160px] mx-auto">
        <ProductPreview />
        <div aria-hidden className="absolute inset-x-0 -bottom-px h-12 bg-gradient-to-t from-ink-950 to-transparent pointer-events-none" />
      </div>
    </section>
  )
}

/** A static, faithful miniature of the editor: transcript, preview, AI plan and timeline. */
function ProductPreview() {
  const [frame] = useThumbs([SENTS[3].s + 400], 640, 360)
  const words: [string, 'cut' | 'filler' | null][] = [
    ['Okay,', 'cut'], ['is', 'cut'], ['it', 'cut'], ['recording?', 'cut'], ['Welcome', null], ['back', null], ['to', null], ['Small', null], ['Room', null], ['Sound.', null],
    ['Most', null], ['people', null], ['think', null], ['a', null], ['home', null], ['studio', null], ['costs,', null], ['uh,', 'filler'], ['thousands', null], ['of', null], ['dollars.', null],
  ]
  const clips = [[0, 8, 1], [8, 31], [31, 34, 1], [34, 58], [58, 62, 1], [62, 100]]
  return (
    <div className="rounded-xl border border-ink-600 bg-ink-900 shadow-[0_30px_80px_-20px_rgba(0,0,0,.8)] overflow-hidden text-left">
      {/* title bar */}
      <div className="flex items-center gap-2 h-10 px-4 border-b border-ink-700 bg-ink-850">
        <span className="flex gap-1.5"><i className="w-2.5 h-2.5 rounded-full bg-ink-600" /><i className="w-2.5 h-2.5 rounded-full bg-ink-600" /><i className="w-2.5 h-2.5 rounded-full bg-ink-600" /></span>
        <span className="ml-3 min-w-0 truncate text-[12.5px] text-fog-300">Episode 14, home studio on a budget</span>
        <span className="ml-auto rounded-md bg-accent-500 px-2.5 py-1 text-[11.5px] font-medium text-white">Export</span>
      </div>
      <div className="grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] md:min-h-[300px]">
        {/* transcript */}
        <div className="hidden md:block border-r border-ink-700 p-4">
          <div className="text-[11px] font-medium text-fog-500 uppercase tracking-wider">Transcript</div>
          <p className="mt-3 text-[13.5px] leading-7 text-fog-200">
            {words.map(([w, s], i) => (
              <span key={i}><span className={clsx(s === 'cut' && 'text-accent-300/80 line-through decoration-accent-400', s === 'filler' && 'bg-accent-400/15 rounded px-0.5 shadow-[inset_0_-2px_0_#8E80FF]')}>{w}</span>{' '}</span>
            ))}
          </p>
        </div>
        {/* preview */}
        <div className="p-4 flex flex-col">
          <div className="relative rounded-lg overflow-hidden bg-black aspect-video">
            <img src={frame} alt="" className="absolute inset-0 w-full h-full object-cover" />
            <span className="absolute bottom-3 inset-x-0 text-center text-[14px] font-semibold [text-shadow:0_1px_3px_#000]">a home studio costs thousands</span>
          </div>
          <div className="mt-3 flex items-center gap-2 text-[12px] text-fog-400">
            <span className="w-7 h-7 rounded-full bg-fog-100 text-ink-950 grid place-items-center"><Play size={12} fill="currentColor" /></span>
            <span className="font-mono">0:12.4 / 3:03.2</span>
            <span className="ml-auto text-jade-400">−43.6 s</span>
          </div>
        </div>
        {/* AI panel */}
        <div className="hidden md:flex flex-col border-l border-ink-700 p-4">
          <div className="text-[11px] font-medium text-fog-500 uppercase tracking-wider">Edit with AI</div>
          <div className="mt-3 self-end max-w-[90%] rounded-lg bg-ink-750 px-3 py-2 text-[12.5px]">Tighten the opening and remove repeated takes</div>
          <div className="mt-3 rounded-lg border border-ink-700 bg-ink-850 p-3 text-[12.5px]">
            <div className="font-medium">Plan: 14 edits, −43.6 s</div>
            {['Cut the pre-roll (0:00–0:08)', 'Remove 3 repeated takes', 'Remove 10 filler words'].map(t => (
              <div key={t} className="mt-2 flex items-center gap-2 text-fog-300"><span className="w-3.5 h-3.5 rounded bg-accent-500 grid place-items-center"><Check size={10} strokeWidth={3} className="text-white" /></span>{t}</div>
            ))}
            <div className="mt-3 flex gap-2"><span className="flex-1 text-center rounded-md bg-accent-500 py-1.5 text-white font-medium">Apply</span><span className="flex-1 text-center rounded-md border border-ink-600 py-1.5 text-fog-300">Review</span></div>
          </div>
        </div>
      </div>
      {/* timeline */}
      <div className="border-t border-ink-700 px-4 py-3 bg-ink-850">
        <div className="relative h-9 rounded-md bg-ink-800">
          {clips.map(([a, b, x], k) => (
            <div key={k} className={clsx('absolute top-1 bottom-1 rounded', x ? 'hatch opacity-80' : 'bg-sky-500/30 border border-sky-400/50')} style={{ left: `${a}%`, width: `calc(${b - a}% - 3px)` }} />
          ))}
          <div className="absolute top-[-4px] bottom-[-4px] w-[2px] bg-fog-100 rounded" style={{ left: '22%' }} />
        </div>
        <div className="mt-1.5 h-5 rounded bg-ink-800 flex items-center gap-[2px] px-1 overflow-hidden">
          {Array.from({ length: 120 }).map((_, i) => <span key={i} className="flex-1 bg-jade-500/50 rounded-sm" style={{ height: `${25 + Math.abs(Math.sin(i * 1.7) * 55) + (i % 7) * 3}%` }} />)}
        </div>
      </div>
    </div>
  )
}

/* ============ Features ============ */
const FEATURES = [
  { icon: Sparkles, t: 'Plain-English edits', d: '“Remove the retakes and make three Shorts.” The AI turns that into a list of specific cuts you can read before anything changes.' },
  { icon: MousePointerClick, t: 'Edit the transcript', d: 'Select words and press Delete. The video follows the text, so cutting a sentence is as easy as editing a document.' },
  { icon: Undo2, t: 'Undo a whole instruction', d: 'Every AI run is grouped. One click reverts all of it, while edits you made afterwards stay in place.' },
  { icon: ShieldCheck, t: 'Checked before applied', d: 'Each proposed cut is validated against the current timeline. Invalid edits are rejected, never applied silently.' },
  { icon: Captions, t: 'Captions from word timings', d: 'Captions are generated from the transcript, styled for Shorts, and editable line by line.' },
  { icon: History, t: 'Full version history', d: 'Jump to any earlier version or snapshot. Nothing is ever lost, including the parts you cut.' },
]
function Features() {
  return (
    <Section id="features" eyebrow="Features" title="An AI editor you can actually trust" sub="The AI suggests. You decide. Every change is visible, explained and reversible.">
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-px rounded-xl overflow-hidden border border-ink-700 bg-ink-700">
        {FEATURES.map(f => (
          <div key={f.t} className="bg-ink-950 p-6 md:p-7">
            <span className="w-9 h-9 rounded-lg border border-ink-600 bg-ink-850 grid place-items-center text-accent-300"><f.icon size={17} /></span>
            <h3 className="mt-4 text-[16px] font-semibold">{f.t}</h3>
            <p className="mt-2 text-[14px] text-fog-400 leading-relaxed">{f.d}</p>
          </div>
        ))}
      </div>
    </Section>
  )
}

/* ============ How it works ============ */
const STEPS = [
  { icon: UploadCloud, t: 'Upload', d: 'Drop in a long recording. Large files upload in parts and resume if your connection drops.' },
  { icon: AudioLines, t: 'Index', d: 'Cutline transcribes every word and finds pauses, filler words, shots and repeated takes.' },
  { icon: Scissors, t: 'Edit', d: 'Ask for changes in plain English, or cut directly in the transcript and timeline.' },
  { icon: Smartphone, t: 'Export', d: 'Render the main edit and vertical Shorts with captions, then share a review link.' },
]
function How() {
  return (
    <Section id="how" eyebrow="How it works" title="From raw recording to finished cut in four steps">
      <ol className="grid md:grid-cols-4 gap-4">
        {STEPS.map((s, i) => (
          <li key={s.t} className="card p-5">
            <div className="flex items-center justify-between">
              <span className="w-9 h-9 rounded-lg bg-ink-800 grid place-items-center text-fog-200"><s.icon size={17} /></span>
              <span className="font-mono text-[12px] text-fog-500">0{i + 1}</span>
            </div>
            <h3 className="mt-4 text-[16px] font-semibold">{s.t}</h3>
            <p className="mt-2 text-[14px] text-fog-400 leading-relaxed">{s.d}</p>
          </li>
        ))}
      </ol>
    </Section>
  )
}

/* ============ Principle: the AI never touches the video ============ */
function Principle() {
  const ops = [
    ['cut', '0:00.0 → 0:08.2', 'Pre-roll before the intro'],
    ['cut', '0:41.3 → 0:47.9', 'Repeated take, kept the last one'],
    ['cut', '1:12.6 → 1:13.0', 'Filler word “uh”'],
    ['addShorts', '3 sequences', 'Strongest standalone moments'],
  ]
  return (
    <Section eyebrow="Built for control" title="The AI never touches your video" sub="It can only propose small, typed edits. Each one is checked against your timeline, written to a history, and grouped so a single click undoes the whole instruction.">
      <div className="grid lg:grid-cols-[1.3fr_1fr] gap-6 items-start">
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between px-5 h-11 border-b border-ink-700 text-[13px]">
            <span className="text-fog-300">AI run 1 · “Tighten the opening”</span>
            <span className="inline-flex items-center gap-1.5 text-jade-400"><ShieldCheck size={14} /> All edits valid</span>
          </div>
          <ul className="divide-y divide-ink-700">
            {ops.map(([op, at, why]) => (
              <li key={at} className="flex items-center gap-4 px-5 py-3.5 text-[13.5px]">
                <span className="font-mono text-[12px] rounded bg-accent-400/10 text-accent-300 px-1.5 py-0.5 w-[78px] text-center">{op}</span>
                <span className="font-mono text-[12.5px] text-fog-200 w-[140px] shrink-0">{at}</span>
                <span className="text-fog-400 truncate">{why}</span>
              </li>
            ))}
          </ul>
        </div>
        <ul className="grid gap-5">
          {[
            ['Review before applying', 'The plan appears first. Untick any cut you want to keep.'],
            ['See exactly what changed', 'AI cuts are marked in violet, yours in cyan, on both transcript and timeline.'],
            ['Revert one run, keep the rest', 'Undo everything an instruction did without losing later manual edits.'],
          ].map(([t, d]) => (
            <li key={t} className="flex gap-3">
              <span className="mt-0.5 w-5 h-5 shrink-0 rounded-full bg-accent-500/15 text-accent-300 grid place-items-center"><Check size={12} strokeWidth={3} /></span>
              <div><div className="text-[15px] font-medium">{t}</div><p className="mt-1 text-[14px] text-fog-400 leading-relaxed">{d}</p></div>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  )
}

/* ============ Outputs ============ */
function Outputs() {
  const thumbs = useThumbs([SENTS[4].s + 300, SENTS[9].s + 300, SENTS[19].s + 300, SENTS[26].s + 300], 480, 270)
  const shorts = [
    { t: 'Your room is the biggest microphone', d: '0:35', img: thumbs[1] },
    { t: 'A $60 mic beat our condenser', d: '0:37', img: thumbs[2] },
    { t: 'One soft light is enough', d: '0:27', img: thumbs[3] },
  ]
  return (
    <Section eyebrow="Exports" title="One recording, every format" sub="Render the full edit for YouTube and vertical Shorts for everywhere else, all from the same timeline.">
      <div className="grid lg:grid-cols-[1.6fr_1fr_1fr_1fr] gap-4 items-end">
        <figure className="card p-2.5">
          <div className="relative rounded-lg overflow-hidden aspect-video bg-black"><img src={thumbs[0]} alt="" className="w-full h-full object-cover" /><span className="absolute top-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px]">16:9</span></div>
          <figcaption className="px-1 pt-2.5 pb-1"><div className="text-[14px] font-medium">Main edit</div><div className="text-[12.5px] text-fog-500">1080p · 3:03</div></figcaption>
        </figure>
        {shorts.map(s => (
          <figure key={s.t} className="card p-2.5">
            <div className="relative rounded-lg overflow-hidden aspect-[9/16] bg-black"><img src={s.img} alt="" className="w-full h-full object-cover" /><span className="absolute top-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px]">9:16</span></div>
            <figcaption className="px-1 pt-2.5 pb-1"><div className="text-[13.5px] font-medium leading-snug line-clamp-2">{s.t}</div><div className="text-[12.5px] text-fog-500 mt-0.5">Short · {s.d}</div></figcaption>
          </figure>
        ))}
      </div>
    </Section>
  )
}

/* ============ CTA ============ */
function CTA() {
  const nav = useNavigate()
  return (
    <section className="px-5 md:px-8 pb-24 max-w-[1160px] mx-auto">
      <div className="relative overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 px-6 py-14 md:py-16 text-center">
        <div aria-hidden className="absolute left-1/2 -translate-x-1/2 bottom-[-200px] w-[700px] h-[320px] rounded-full bg-accent-500/15 blur-[100px]" />
        <h2 className="relative text-[28px] md:text-[36px] font-semibold">Your next edit is one sentence away</h2>
        <p className="relative mt-3 text-fog-400">Open the demo episode and ask for an edit. Nothing to install.</p>
        <div className="relative mt-7 flex flex-wrap justify-center gap-3">
          <Button size="lg" variant="agent" onClick={() => nav('/editor')}>Open the editor <ArrowRight size={16} /></Button>
          <Button size="lg" variant="secondary" onClick={() => nav('/pricing')}>See pricing</Button>
        </div>
      </div>
    </section>
  )
}

export default function Landing() {
  return (
    <MarketingLayout>
      <Hero />
      <Features />
      <How />
      <Principle />
      <Outputs />
      <CTA />
    </MarketingLayout>
  )
}
