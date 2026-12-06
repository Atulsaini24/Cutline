/* The hands-on side of Cutline: design the captions, pick transitions and a colour look, and put titles,
   lower thirds and callouts on screen. Every change is an undoable op, exactly like an AI edit. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Play, Plus, RotateCcw, Trash2, Type } from 'lucide-react'
import clsx from 'clsx'
import { useEditor, usePlayback } from '../../store/editor'
import { INDEX, SENTS, isSample, sentMid, snippet } from '../../lib/sample'
import { capEdits, keptIn, srcToTl, tlToSrc, type NewOp } from '../../lib/timeline'
import { fmtShort, secs } from '../../lib/format'
import { DEMO_MAIN, poster } from './Preview'
import { Pill } from '../ui'
import { FONT } from '../../lib/fxdraw'
import { BrandKitCard, ThumbnailMaker } from './Brand'
import {
  LANGUAGES,
  LOOKS,
  TEXT_KINDS,
  TRANSITIONS,
  captionPresets,
  resolveLook,
  seamTransitions,
  transitionInfo,
  type CapAnim,
  type CapFont,
  type CaptionLook,
  type CaptionPreset,
  type LookId,
  type TextKind,
  type TextOverlay,
  type TransitionKind,
} from '../../../../shared/fx'

const op = (o: Omit<NewOp, 'author'>): NewOp => ({ ...o, author: 'user' }) as NewOp
const Section = ({
  title,
  hint,
  children,
  right,
}: {
  title: string
  hint?: string
  children: React.ReactNode
  right?: React.ReactNode
}) => (
  <section className="px-4 py-4 border-b border-ink-700">
    <div className="flex items-center gap-2">
      <h3 className="text-[13px] font-semibold text-fog-100">{title}</h3>
      <span className="ml-auto">{right}</span>
    </div>
    {hint && <p className="text-[12px] text-fog-500 mt-0.5 mb-2.5 leading-snug">{hint}</p>}
    {!hint && <div className="h-2.5" />}
    {children}
  </section>
)
const Label = ({ children }: { children: React.ReactNode }) => (
  <div className="text-[11.5px] text-fog-500 mb-1.5 mt-3">{children}</div>
)
function Chips<T extends string | number | boolean>({
  options,
  value,
  onChange,
  label,
}: {
  options: { id: T; label: React.ReactNode; title?: string }[]
  value: T
  onChange: (v: T) => void
  label: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1">
      {options.map(o => (
        <button
          key={String(o.id)}
          role="radio"
          aria-checked={value === o.id}
          title={o.title}
          onClick={() => value !== o.id && onChange(o.id)}
          className={clsx(
            'h-7 px-2.5 rounded-md text-[12px] font-medium border transition-colors',
            value === o.id
              ? 'bg-fog-100 text-ink-950 border-fog-100'
              : 'border-ink-600 text-fog-300 hover:border-ink-500 hover:text-fog-100',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
const SWATCHES = ['#FFFFFF', '#FFE14D', '#FFD27A', '#5CF2C3', '#7DD3FC', '#FF5C93', '#FF4FD8', '#F4F1EA']
/** Colour swatches plus a full colour picker that commits when the picker closes. */
function ColorPick({
  value,
  onChange,
  label,
}: {
  value: string
  onChange: (c: string) => void
  label: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const f = () => onChange(el.value.toUpperCase())
    el.addEventListener('change', f)
    return () => el.removeEventListener('change', f)
  }, [onChange])
  return (
    <div className="flex items-center gap-1.5 flex-wrap" role="radiogroup" aria-label={label}>
      {SWATCHES.map(c => (
        <button
          key={c}
          role="radio"
          aria-checked={value.toUpperCase() === c}
          aria-label={c}
          onClick={() => value.toUpperCase() !== c && onChange(c)}
          className={clsx(
            'w-6 h-6 rounded-full ring-offset-2 ring-offset-ink-900 transition',
            value.toUpperCase() === c ? 'ring-2 ring-fog-100' : 'ring-1 ring-ink-600 hover:ring-fog-400',
          )}
          style={{ background: c }}
        />
      ))}
      <label
        className="relative w-6 h-6 rounded-full overflow-hidden ring-1 ring-ink-600 cursor-pointer"
        title="Any colour"
        style={{ background: 'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)' }}
      >
        <input
          ref={ref}
          type="color"
          defaultValue={value}
          aria-label={`${label}: any colour`}
          className="absolute inset-0 opacity-0 cursor-pointer"
        />
      </label>
    </div>
  )
}

/* ---------------- Captions ---------------- */
const FONTS: { id: CapFont; label: string }[] = [
  { id: 'sans', label: 'Sans' },
  { id: 'display', label: 'Display' },
  { id: 'impact', label: 'Impact' },
  { id: 'serif', label: 'Serif' },
  { id: 'mono', label: 'Mono' },
]
const ANIMS: { id: CapAnim; label: string; title: string }[] = [
  { id: 'none', label: 'Still', title: 'No animation' },
  { id: 'highlight', label: 'Highlight', title: 'The spoken word lights up' },
  { id: 'karaoke', label: 'Karaoke', title: 'Words fill with colour as they are said' },
  { id: 'pop', label: 'Pop', title: 'Each word bounces in' },
  { id: 'glow', label: 'Glow', title: 'Neon glow' },
]
function PresetTile({ id, active, onPick }: { id: CaptionPreset; active: boolean; onPick: () => void }) {
  const p = captionPresets.find(x => x.id === id)!
  const sample = ['Make', 'it', 'pop']
  return (
    <button
      onClick={onPick}
      aria-pressed={active}
      title={p.hint}
      className={clsx(
        'group relative rounded-lg overflow-hidden text-left transition',
        active ? 'ring-2 ring-accent-400' : 'ring-1 ring-ink-700 hover:ring-ink-500',
      )}
    >
      <div className="h-[58px] grid place-items-center bg-[radial-gradient(120%_120%_at_30%_20%,#28343A,#0B1215)] px-2">
        <span
          className={clsx('whitespace-nowrap', p.box && 'bg-black/75 rounded px-1.5 py-0.5')}
          style={{
            font: FONT[p.font](p.chunk ? 17 : p.font === 'serif' ? 17 : 13),
            textShadow:
              p.anim === 'glow'
                ? `0 0 8px ${p.accent}, 0 0 2px ${p.accent}`
                : p.font === 'display' || p.font === 'impact'
                  ? '0 0 3px #000, 0 0 3px #000'
                  : '0 1px 4px rgba(0,0,0,.8)',
          }}
        >
          {sample.map((w, i) => {
            const on =
              p.anim === 'highlight'
                ? i === 1
                : p.anim === 'karaoke'
                  ? i < 2
                  : p.anim === 'pop'
                    ? i === 2
                    : false
            return (
              <span key={w} style={{ color: on ? p.accent : p.color }}>
                {p.upper ? w.toUpperCase() : w}
                {i < 2 ? ' ' : ''}
              </span>
            )
          })}
        </span>
      </div>
      <div className="px-2 py-1.5 bg-ink-850">
        <div className="text-[12px] font-semibold text-fog-100">{p.label}</div>
        <div className="text-[10.5px] text-fog-500 truncate">{p.hint}</div>
      </div>
    </button>
  )
}

export function CaptionsPanel() {
  const { tl, commit, translateCaptions } = useEditor()
  const [langBusy, setLangBusy] = useState<string | null>(null)
  const tr = tl.cap.tr ?? null
  const look = resolveLook(tl.cap.style, tl.cap.look)
  const custom = Object.keys(tl.cap.look ?? {}).length > 0
  const [q, setQ] = useState('')
  const setStyle = (style: CaptionStyle) =>
    style !== tl.cap.style &&
    commit([
      op({
        type: 'captionStyle',
        label: `Caption look: ${captionPresets.find(p => p.id === style)!.label}`,
        p: { style },
      }),
    ])
  const set = <K extends keyof CaptionLook>(k: K, v: CaptionLook[K], what: string) =>
    commit([op({ type: 'captionLook', label: `Captions: ${what}`, p: { [k]: v } })])
  const jump = (src: number) => {
    const p = usePlayback.getState()
    p.setT(srcToTl(useEditor.getState().ranges(), src))
  }
  const edits = useMemo(() => capEdits(tl, INDEX.sentences), [tl.cap])
  const rows = useMemo(
    () =>
      SENTS.map(s => {
        const kept = s.w
          .filter(w => keptIn(tl.v1, (w.s + w.e) / 2) && w.text !== '(speech)')
          .map(w => w.text)
          .join(' ')
        return { s, kept, edited: edits[s.i] }
      }).filter(r => r.kept || r.edited != null),
    [tl.v1, edits],
  )
  const shown = q ? rows.filter(r => (r.edited ?? r.kept).toLowerCase().includes(q.toLowerCase())) : rows
  return (
    <div className="pb-10">
      <div className="px-4 pt-4 flex items-center gap-2.5">
        <button
          role="switch"
          aria-checked={tl.cap.on}
          aria-label="Captions on"
          onClick={() =>
            commit([
              op({
                type: 'captionsOn',
                label: tl.cap.on ? 'Turned captions off' : 'Turned captions on',
                p: { on: !tl.cap.on },
              }),
            ])
          }
          className={clsx(
            'relative w-9 h-5 rounded-full transition',
            tl.cap.on ? 'bg-accent-400' : 'bg-ink-600',
          )}
        >
          <motion.span
            layout
            className="absolute top-0.5 w-4 h-4 rounded-full bg-fog-100"
            style={{ left: tl.cap.on ? 18 : 2 }}
          />
        </button>
        <span className="text-[13.5px] font-semibold">Captions</span>
        <span className="ml-auto text-[11.5px] text-fog-500">
          Double-click a caption in the player to edit it
        </span>
      </div>
      <Section
        title="Look"
        hint="Pick a style, then make it yours below. Shorts use the same colours, bigger."
      >
        <div className="grid grid-cols-2 gap-2">
          {captionPresets.map(p => (
            <PresetTile key={p.id} id={p.id} active={tl.cap.style === p.id} onPick={() => setStyle(p.id)} />
          ))}
        </div>
      </Section>
      <Section
        title="Customise"
        right={
          custom && (
            <button
              onClick={() =>
                commit([
                  op({
                    type: 'captionStyle',
                    label: 'Captions: reset to preset',
                    p: { style: tl.cap.style },
                  }),
                ])
              }
              className="inline-flex items-center gap-1 text-[11.5px] text-fog-400 hover:text-fog-100"
            >
              <RotateCcw size={12} />
              Reset
            </button>
          )
        }
      >
        <Label>Font</Label>
        <Chips
          label="Font"
          value={look.font}
          onChange={v => set('font', v, `${v} font`)}
          options={FONTS.map(f => ({
            id: f.id,
            label: <span style={{ font: FONT[f.id](12.5) }}>{f.label}</span>,
          }))}
        />
        <Label>Text colour</Label>
        <ColorPick label="Text colour" value={look.color} onChange={c => set('color', c, 'text colour')} />
        {look.anim !== 'none' && (
          <>
            <Label>Highlight colour</Label>
            <ColorPick
              label="Highlight colour"
              value={look.accent}
              onChange={c => set('accent', c, 'highlight colour')}
            />
          </>
        )}
        <Label>Animation</Label>
        <Chips
          label="Animation"
          value={look.anim}
          onChange={v => set('anim', v, `${v} animation`)}
          options={ANIMS}
        />
        <div className="grid grid-cols-2 gap-x-3">
          <div>
            <Label>Position</Label>
            <Chips
              label="Position"
              value={look.pos}
              onChange={v => set('pos', v, `position ${v}`)}
              options={[
                { id: 'top', label: 'Top' },
                { id: 'middle', label: 'Middle' },
                { id: 'bottom', label: 'Bottom' },
              ]}
            />
          </div>
          <div>
            <Label>Size</Label>
            <Chips
              label="Size"
              value={look.size}
              onChange={v => set('size', v, `size ${v}`)}
              options={[
                { id: 'S', label: 'S' },
                { id: 'M', label: 'M' },
                { id: 'L', label: 'L' },
              ]}
            />
          </div>
        </div>
        <Label>Words on screen at once</Label>
        <Chips
          label="Words at once"
          value={look.chunk}
          onChange={v => set('chunk', v, v ? `${v} words at a time` : 'whole lines')}
          options={[
            { id: 0, label: 'Full line' },
            { id: 1, label: '1' },
            { id: 2, label: '2' },
            { id: 3, label: '3' },
            { id: 4, label: '4' },
            { id: 6, label: '6' },
          ]}
        />
        <div className="flex gap-1.5 mt-3">
          <Chips
            label="Uppercase"
            value={look.upper}
            onChange={v => set('upper', v, v ? 'uppercase' : 'normal case')}
            options={[
              { id: true, label: 'ABC' },
              { id: false, label: 'Abc' },
            ]}
          />
          <Chips
            label="Background"
            value={look.box}
            onChange={v => set('box', v, v ? 'background box' : 'no box')}
            options={[
              { id: true, label: 'Box' },
              { id: false, label: 'No box' },
            ]}
          />
        </div>
      </Section>
      <Section
        title="Language"
        hint="Captions in another language, written by the AI from what was said. The video and voice stay as they are."
      >
        <div className="flex items-center gap-2">
          <select
            value={langBusy ?? tr?.lang ?? ''}
            disabled={!!langBusy}
            aria-label="Caption language"
            onChange={async e => {
              const v = e.target.value || null
              setLangBusy(v ?? 'Original')
              await translateCaptions(v)
              setLangBusy(null)
            }}
            className="h-8 flex-1 rounded-md bg-ink-800 border border-ink-600 text-[12.5px] px-2 outline-none focus:border-accent-400 disabled:opacity-60"
          >
            <option value="">Original (as spoken)</option>
            {LANGUAGES.map(l => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          {langBusy && (
            <span className="text-[11.5px] text-fog-400 inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full border-2 border-accent-400 border-r-transparent animate-spin" />
              Translating
            </span>
          )}
        </div>
      </Section>
      <section className="px-4 pt-4">
        <div className="flex items-center gap-2">
          <h3 className="text-[13px] font-semibold">Edit the words</h3>
          <span className="text-[11.5px] text-fog-500">{Object.keys(tl.cap.edits).length} edited</span>
        </div>
        <p className="text-[12px] text-fog-500 mt-0.5 mb-2">
          Fix spelling, rephrase, or clear a line to hide that caption. Cuts update captions on their own.
        </p>
        <input
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="Find a caption…"
          aria-label="Find a caption"
          className="w-full h-8 rounded-md bg-ink-850 border border-ink-600 px-2.5 text-[12.5px] outline-none focus:border-accent-400 mb-1"
        />
        <div className="grid">
          {shown.map(({ s, kept, edited }) => {
            const text = tr ? (tr.lines[s.i] ?? edited ?? kept) : (edited ?? kept)
            return (
              <div
                key={s.i}
                className="grid grid-cols-[46px_1fr_auto] gap-2 py-1.5 border-t border-ink-750 items-start"
              >
                <button
                  onClick={() => jump(s.s)}
                  title="Jump here"
                  className="pt-1.5 text-left text-[11.5px] text-fog-500 hover:text-accent-300 font-mono"
                >
                  {fmtShort(srcToTl(tl.v1, s.s))}
                  {edited != null && (
                    <span className="block mt-1">
                      <Pill tone="user">{edited ? 'Edited' : 'Hidden'}</Pill>
                    </span>
                  )}
                </button>
                <textarea
                  defaultValue={text}
                  key={text}
                  rows={1}
                  aria-label={`Caption ${s.i + 1}`}
                  placeholder="(hidden)"
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      ;(e.target as HTMLTextAreaElement).blur()
                    }
                  }}
                  onBlur={e => {
                    const v = e.target.value.trim()
                    if (v !== text && tr) {
                      commit([
                        op({
                          type: 'captionTranslate',
                          label: `Edited ${tr.lang} caption`,
                          p: { tr: { ...tr, lines: { ...tr.lines, [s.i]: v } } },
                        }),
                      ])
                      return
                    }
                    if (v !== text)
                      commit([
                        op({
                          type: 'captionEdit',
                          label: v
                            ? `Edited caption “${v.slice(0, 28)}${v.length > 28 ? '…' : ''}”`
                            : 'Hid a caption',
                          p: { sent: s.i, text: v, at: sentMid(s.i) },
                        }),
                      ])
                  }}
                  className="w-full resize-none rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-[13px] leading-snug hover:border-ink-600 focus:border-accent-400 focus:bg-ink-800 outline-none"
                  style={{ fieldSizing: 'content' } as any}
                />
                {edited != null && !tr ? (
                  <button
                    onClick={() =>
                      commit([
                        op({
                          type: 'captionEdit',
                          label: 'Restored a caption',
                          p: { sent: s.i, text: kept, at: sentMid(s.i) },
                        }),
                      ])
                    }
                    title="Back to what was said"
                    aria-label="Restore the original caption"
                    className="mt-1 w-6 h-6 grid place-items-center rounded text-fog-500 hover:text-fog-100 hover:bg-ink-750"
                  >
                    <RotateCcw size={12} />
                  </button>
                ) : (
                  <span className="w-6" />
                )}
              </div>
            )
          })}
          {!shown.length && <p className="py-4 text-[12.5px] text-fog-500">No captions match.</p>}
        </div>
      </section>
    </div>
  )
}
type CaptionStyle = CaptionPreset

/* ---------------- Effects: transitions, colour looks, text on screen ---------------- */
function TransitionTile({
  kind,
  active,
  onPick,
  label,
  hint,
}: {
  kind: TransitionKind | null
  active: boolean
  onPick: () => void
  label: string
  hint: string
}) {
  return (
    <button
      onClick={onPick}
      aria-pressed={active}
      title={hint}
      data-trans={kind ?? 'none'}
      className={clsx(
        'tt group rounded-lg overflow-hidden text-left transition',
        active ? 'ring-2 ring-accent-400 tt-on' : 'ring-1 ring-ink-700 hover:ring-ink-500',
      )}
    >
      <div className="relative h-[42px] overflow-hidden bg-black">
        <span className="tt-a absolute inset-0 bg-[linear-gradient(135deg,#F2A65A,#7A3E1D)]" />
        {kind && <span className="tt-b absolute inset-0 bg-[linear-gradient(135deg,#5FBFB1,#123D3A)]" />}
        {kind && <span className="tt-x absolute inset-0" />}
      </div>
      <div className="px-1.5 py-1 bg-ink-850 text-[11px] font-medium text-fog-200 truncate">{label}</div>
    </button>
  )
}
// tiny looping demos of each transition, played on hover and on the chosen one
const TT_CSS = `
.tt .tt-b{opacity:0}.tt:hover .tt-b,.tt-on .tt-b{animation:ttB 1.8s infinite}
@keyframes ttB{0%,30%{opacity:0}60%,100%{opacity:1}}
[data-trans=dip]:hover .tt-b,[data-trans=dip].tt-on .tt-b{animation:ttDipB 1.8s infinite}@keyframes ttDipB{0%,45%{opacity:0}46%{opacity:.01}75%,100%{opacity:1}}
[data-trans=dip]:hover .tt-a,[data-trans=dip].tt-on .tt-a{animation:ttDipA 1.8s infinite}@keyframes ttDipA{0%,15%{opacity:1}45%{opacity:0}100%{opacity:0}}
[data-trans=flash]:hover .tt-x,[data-trans=flash].tt-on .tt-x{animation:ttFlash 1.8s infinite;background:#fff}@keyframes ttFlash{0%,38%{opacity:0}42%{opacity:1}70%,100%{opacity:0}}
[data-trans=flash]:hover .tt-b,[data-trans=flash].tt-on .tt-b{animation:ttCut 1.8s infinite}@keyframes ttCut{0%,41%{opacity:0}42%,100%{opacity:1}}
[data-trans=zoom]:hover .tt-a,[data-trans=zoom].tt-on .tt-a{animation:ttZoom 1.8s infinite;z-index:2}@keyframes ttZoom{0%,30%{transform:scale(1);opacity:1}60%,100%{transform:scale(1.8);opacity:0}}
[data-trans=zoom]:hover .tt-b,[data-trans=zoom].tt-on .tt-b{animation:none;opacity:1}
[data-trans=slide]:hover .tt-b,[data-trans=slide].tt-on .tt-b{animation:ttSlide 1.8s infinite;opacity:1}@keyframes ttSlide{0%,30%{transform:translateX(100%)}60%,100%{transform:translateX(0)}}
[data-trans=slide]:hover .tt-a,[data-trans=slide].tt-on .tt-a{animation:ttSlideA 1.8s infinite}@keyframes ttSlideA{0%,30%{transform:translateX(0)}60%,100%{transform:translateX(-100%)}}
[data-trans=wipe]:hover .tt-b,[data-trans=wipe].tt-on .tt-b{animation:ttWipe 1.8s infinite;opacity:1}@keyframes ttWipe{0%,30%{clip-path:inset(0 0 0 100%)}60%,100%{clip-path:inset(0 0 0 0)}}
[data-trans=blur]:hover .tt-a,[data-trans=blur].tt-on .tt-a{animation:ttBlur 1.8s infinite;z-index:2}@keyframes ttBlur{0%,25%{filter:blur(0);opacity:1}60%,100%{filter:blur(8px);opacity:0}}
[data-trans=blur]:hover .tt-b,[data-trans=blur].tt-on .tt-b{animation:none;opacity:1}
`
const TEXT_COLORS = ['#F7BE4A', '#FF7B3D', '#5CF2C3', '#7DD3FC', '#FF5C93', '#FFFFFF']

export function EffectsPanel() {
  const { tl, commit, seq } = useEditor()
  const ranges = useEditor(s => s.ranges())
  const main = seq === 'main'
  const seams = useMemo(() => seamTransitions(tl.v1, tl.fx), [tl.v1, tl.fx])
  const cuts = useMemo(
    () =>
      tl.v1
        .map((iv, k) => ({ iv, k }))
        .filter(x => x.k > 0)
        .map(({ iv, k }) => {
          const prev = tl.v1[k - 1]
          const gap = iv.s - prev.e > 5
          return {
            k,
            at: iv.s,
            t: srcToTl(tl.v1, iv.s),
            gap,
            what: gap ? snippet(prev.e, iv.s) : 'a split',
            own: tl.fx?.trans[String(iv.s)],
          }
        }),
    [tl.v1, tl.fx],
  )
  const all = tl.fx?.transAll ?? null
  const playAt = (t: number) => {
    const p = usePlayback.getState()
    p.setT(Math.max(0, t - 1500))
    p.setPlaying(true)
  }
  const addText = (kind: TextKind) => {
    const t = usePlayback.getState().t
    const at = Math.round(tlToSrc(ranges, t))
    const base: Record<TextKind, Partial<TextOverlay>> = {
      title: { text: 'Your title', sub: 'A line about it' },
      lower: { text: 'Name Surname', sub: 'Role or @handle' },
      callout: { text: 'Worth remembering' },
    }
    commit([
      op({
        type: 'addText',
        label: `Added ${TEXT_KINDS.find(k => k.id === kind)!.label.toLowerCase()}`,
        p: {
          id: 'tx' + Date.now().toString(36),
          kind,
          at,
          dur: kind === 'title' ? 3000 : 4000,
          ...base[kind],
        } as TextOverlay,
      }),
    ])
  }
  const upd = (id: string, p: Partial<TextOverlay>, what: string) =>
    commit([op({ type: 'updateText', label: what, p: { id, ...p } })])
  return (
    <div className="pb-10">
      <style>{TT_CSS}</style>
      <BrandKitCard />
      <Section
        title="Transitions"
        hint="Smooth the jumps between shots. Choose one for every cut, then change single cuts below or on the timeline."
      >
        <div className="grid grid-cols-4 gap-1.5">
          <TransitionTile
            kind={null}
            label="Plain cut"
            hint="No transition"
            active={!all}
            onPick={() =>
              all &&
              commit([op({ type: 'setTransitionAll', label: 'Transitions: plain cuts', p: { kind: null } })])
            }
          />
          {TRANSITIONS.map(t => (
            <TransitionTile
              key={t.id}
              kind={t.id}
              label={t.label}
              hint={t.hint}
              active={all === t.id}
              onPick={() =>
                all !== t.id &&
                commit([
                  op({
                    type: 'setTransitionAll',
                    label: `Transitions: ${t.label} on every cut`,
                    p: { kind: t.id },
                  }),
                ])
              }
            />
          ))}
        </div>
        <Label>Length</Label>
        <Chips
          label="Transition length"
          value={tl.fx?.transMs ?? 0}
          onChange={v =>
            commit([
              op({
                type: 'setTransitionLength',
                label: v
                  ? `Transitions: ${(v / 1000).toFixed(2).replace(/0$/, '')} s`
                  : 'Transitions: default length',
                p: { ms: v || null },
              }),
            ])
          }
          options={[
            { id: 250, label: 'Snappy', title: '0.25 s' },
            { id: 0, label: 'Natural', title: 'Each transition’s own length' },
            { id: 800, label: 'Slow', title: '0.8 s' },
            { id: 1400, label: 'Dreamy', title: '1.4 s' },
          ]}
        />
        {main && cuts.length > 0 && (
          <>
            <Label>Each cut ({seams.length} with a transition)</Label>
            <div className="grid gap-1 max-h-[260px] overflow-y-auto pr-1">
              {cuts.map(c => {
                const cur = seams.find(s => s.k === c.k)?.kind ?? null
                return (
                  <div
                    key={c.at}
                    className="flex items-center gap-2 rounded-md border border-ink-700 px-2 py-1"
                  >
                    <button
                      onClick={() => playAt(c.t)}
                      title="Play across this cut"
                      aria-label={`Play across the cut at ${fmtShort(c.t)}`}
                      className="w-6 h-6 grid place-items-center rounded text-fog-400 hover:text-fog-100 hover:bg-ink-750"
                    >
                      <Play size={11} fill="currentColor" />
                    </button>
                    <span className="min-w-0 flex-1">
                      <span className="font-mono text-[11px] text-fog-300">{fmtShort(c.t)}</span>
                      <span className="block text-[11px] text-fog-500 truncate">
                        {c.gap ? `cut “${c.what}”` : 'split'}
                      </span>
                    </span>
                    <select
                      value={cur ?? ''}
                      aria-label={`Transition at ${fmtShort(c.t)}`}
                      onChange={e => {
                        const v = (e.target.value || null) as TransitionKind | null
                        commit([
                          op({
                            type: 'setTransition',
                            label: `Transition at ${fmtShort(c.t)}: ${v ? transitionInfo(v)!.label : 'plain cut'}`,
                            p: { at: c.at, kind: v },
                          }),
                        ])
                      }}
                      className="h-7 rounded-md bg-ink-800 border border-ink-600 text-[12px] px-1.5 outline-none focus:border-accent-400"
                    >
                      <option value="">Plain cut</option>
                      {TRANSITIONS.map(t => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </Section>
      <Section title="Colour look" hint="One grade for the whole video, in the player and in the export.">
        <div className="grid grid-cols-3 gap-1.5">
          {[{ id: null, label: 'Original', css: 'none', tint: null, hint: 'As shot' }, ...LOOKS].map(l => {
            const active = (tl.fx?.look ?? null) === l.id
            return (
              <button
                key={l.id ?? 'none'}
                aria-pressed={active}
                title={l.hint}
                onClick={() =>
                  !active &&
                  commit([
                    op({
                      type: 'setLook',
                      label: `Colour look: ${l.label}`,
                      p: { look: l.id as LookId | null },
                    }),
                  ])
                }
                className={clsx(
                  'rounded-lg overflow-hidden text-left transition',
                  active ? 'ring-2 ring-accent-400' : 'ring-1 ring-ink-700 hover:ring-ink-500',
                )}
              >
                <div className="relative aspect-video bg-ink-800">
                  {isSample() ? (
                    <img
                      src={poster(DEMO_MAIN)}
                      alt=""
                      className="absolute inset-0 w-full h-full object-cover"
                      style={{ filter: l.css }}
                      draggable={false}
                    />
                  ) : (
                    <span
                      className="absolute inset-0"
                      style={{
                        background: 'linear-gradient(135deg,#C98B5E,#3E5B66 60%,#1B2A2E)',
                        filter: l.css,
                      }}
                    />
                  )}
                  {l.tint && (
                    <span
                      className="absolute inset-0 mix-blend-soft-light"
                      style={{ background: l.tint.replace(/[\d.]+\)$/, '.5)') }}
                    />
                  )}
                  {'bars' in l && l.bars && (
                    <>
                      <span className="absolute inset-x-0 top-0 h-[10%] bg-black" />
                      <span className="absolute inset-x-0 bottom-0 h-[10%] bg-black" />
                    </>
                  )}
                </div>
                <div className="px-1.5 py-1 bg-ink-850 text-[11px] font-medium text-fog-200">{l.label}</div>
              </button>
            )
          })}
        </div>
      </Section>
      <Section
        title="Text on screen"
        hint={
          main
            ? 'Added at the playhead. Text stays with its moment when you cut around it.'
            : 'Text appears on the main edit.'
        }
      >
        <div className="grid grid-cols-3 gap-1.5">
          {TEXT_KINDS.map(k => (
            <button
              key={k.id}
              disabled={!main}
              onClick={() => addText(k.id)}
              title={k.hint}
              className="h-16 rounded-lg border border-dashed border-ink-600 hover:border-accent-400 hover:bg-accent-400/5 text-[12px] font-medium text-fog-200 flex flex-col items-center justify-center gap-1 disabled:opacity-40"
            >
              <span className="w-6 h-6 rounded-md bg-ink-750 grid place-items-center">
                {k.id === 'title' ? (
                  <Type size={13} />
                ) : k.id === 'lower' ? (
                  <span className="w-3 h-2 border-l-2 border-accent-400 bg-fog-400/40" />
                ) : (
                  <span className="w-3.5 h-2 rounded-full bg-lilac-400" />
                )}
              </span>
              <span className="inline-flex items-center gap-1">
                <Plus size={11} />
                {k.label}
              </span>
            </button>
          ))}
        </div>
        <div className="grid gap-2 mt-3">
          <AnimatePresence initial={false}>
            {(tl.texts ?? []).map(o => {
              const a = srcToTl(tl.v1, o.at)
              return (
                <motion.div
                  key={o.id}
                  layout
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  className="rounded-lg border border-ink-700 bg-ink-850 p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <Pill>{TEXT_KINDS.find(k => k.id === o.kind)!.label}</Pill>
                    <button
                      onClick={() => playAt(a + 1500)}
                      className="font-mono text-[11px] text-fog-400 hover:text-accent-300"
                      title="Play from here"
                    >
                      {fmtShort(a)}
                    </button>
                    <select
                      value={o.dur}
                      aria-label="How long it stays on screen"
                      onChange={e =>
                        upd(o.id, { dur: +e.target.value }, `Text on screen for ${secs(+e.target.value)}`)
                      }
                      className="ml-auto h-6 rounded bg-ink-800 border border-ink-600 text-[11px] px-1 outline-none"
                    >
                      {[1500, 2000, 3000, 4000, 5000, 7000, 10000].map(d => (
                        <option key={d} value={d}>
                          {d / 1000} s
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() =>
                        upd(
                          o.id,
                          { at: Math.round(tlToSrc(ranges, usePlayback.getState().t)) },
                          'Moved text to the playhead',
                        )
                      }
                      className="text-[11px] text-fog-400 hover:text-fog-100"
                      title="Move to the playhead"
                    >
                      Move here
                    </button>
                    <button
                      onClick={() =>
                        commit([
                          op({
                            type: 'removeText',
                            label: `Removed “${o.text.slice(0, 24)}”`,
                            p: { id: o.id },
                          }),
                        ])
                      }
                      aria-label="Remove this text"
                      className="w-6 h-6 grid place-items-center rounded text-fog-500 hover:text-coral-400 hover:bg-ink-750"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                  <input
                    defaultValue={o.text}
                    key={'t' + o.text}
                    aria-label="Text"
                    maxLength={120}
                    onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                    onBlur={e => {
                      const v = e.target.value.trim()
                      if (v && v !== o.text) upd(o.id, { text: v }, `Text: “${v.slice(0, 28)}”`)
                      else e.target.value = o.text
                    }}
                    className="mt-2 w-full h-8 rounded-md bg-ink-800 border border-ink-600 px-2 text-[13px] font-semibold outline-none focus:border-accent-400"
                  />
                  {o.kind !== 'callout' && (
                    <input
                      defaultValue={o.sub ?? ''}
                      key={'s' + o.sub}
                      aria-label="Second line"
                      placeholder="Second line (optional)"
                      maxLength={120}
                      onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                      onBlur={e => {
                        const v = e.target.value.trim()
                        if (v !== (o.sub ?? '')) upd(o.id, { sub: v }, 'Text: second line')
                      }}
                      className="mt-1.5 w-full h-7 rounded-md bg-ink-800 border border-ink-600 px-2 text-[12px] outline-none focus:border-accent-400"
                    />
                  )}
                  <div className="mt-2 flex items-center gap-1.5">
                    {TEXT_COLORS.map(c => (
                      <button
                        key={c}
                        aria-label={`Accent ${c}`}
                        onClick={() => upd(o.id, { color: c }, 'Text colour')}
                        className={clsx(
                          'w-4 h-4 rounded-full',
                          (o.color ?? '#F7BE4A') === c
                            ? 'ring-2 ring-fog-100 ring-offset-1 ring-offset-ink-850'
                            : 'ring-1 ring-ink-600',
                        )}
                        style={{ background: c }}
                      />
                    ))}
                  </div>
                </motion.div>
              )
            })}
          </AnimatePresence>
          {!tl.texts?.length && (
            <p className="text-[12px] text-fog-500">
              No text yet. Try a title at the start, or ask the AI: “add a lower third with Maya’s name”.
            </p>
          )}
        </div>
      </Section>
      <ThumbnailMaker />
    </div>
  )
}
