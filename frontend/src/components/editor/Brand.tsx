/* Brand kit: save the look of this video (captions, transitions, colour, text colour, sound) and put it
   on any other video in one click. Thumbnail maker: the frame at the playhead plus a bold headline,
   exported as a 1280×720 PNG ready for YouTube. */
import { useEffect, useRef, useState } from 'react'
import { Download, Image as ImageIcon, Palette, Save, Wand2 } from 'lucide-react'
import clsx from 'clsx'
import { toast } from 'sonner'
import { useEditor, usePlayback } from '../../store/editor'
import {
  lookInfo,
  transitionInfo,
  captionPresets,
  type CaptionLook,
  type CaptionPreset,
  type LookId,
  type TransitionKind,
} from '../../../../shared/fx'
import type { AudioMix, NewOp } from '../../lib/timeline'
import { FONT } from '../../lib/fxdraw'
import { frameGrab } from './Preview'

export interface BrandKit {
  name: string
  style: CaptionPreset
  capLook: Partial<CaptionLook>
  trans: TransitionKind | null
  transMs: number | null
  look: LookId | null
  textColor: string | null
  audio: Partial<AudioMix>
  saved: number
}
const KEY = 'cutline-brand'
export const loadBrand = (): BrandKit | null => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null')
  } catch {
    return null
  }
}

/** The ops that put a brand kit on the current edit (only what differs), as one undoable run. */
export function brandOps(b: BrandKit): NewOp[] {
  const tl = useEditor.getState().tl
  const runId = 'brand' + Date.now().toString(36)
  const o = (x: Omit<NewOp, 'author' | 'runId'>) => ({ ...x, author: 'user', runId }) as NewOp
  const ops: NewOp[] = []
  if (b.style !== tl.cap.style || JSON.stringify(b.capLook) !== JSON.stringify(tl.cap.look ?? {})) {
    ops.push(o({ type: 'captionStyle', label: `Brand: ${b.style} captions`, p: { style: b.style } }))
    if (Object.keys(b.capLook).length)
      ops.push(o({ type: 'captionLook', label: 'Brand: caption colours', p: b.capLook }))
  }
  if (b.trans !== (tl.fx?.transAll ?? null))
    ops.push(
      o({
        type: 'setTransitionAll',
        label: `Brand: ${b.trans ? transitionInfo(b.trans)?.label : 'plain cuts'}`,
        p: { kind: b.trans },
      }),
    )
  if ((b.transMs ?? null) !== (tl.fx?.transMs ?? null))
    ops.push(o({ type: 'setTransitionLength', label: 'Brand: transition length', p: { ms: b.transMs } }))
  if (b.look !== (tl.fx?.look ?? null))
    ops.push(
      o({
        type: 'setLook',
        label: `Brand: ${lookInfo(b.look)?.label ?? 'original'} look`,
        p: { look: b.look },
      }),
    )
  if (b.textColor)
    for (const t of tl.texts ?? [])
      if (t.color !== b.textColor)
        ops.push(o({ type: 'updateText', label: 'Brand: text colour', p: { id: t.id, color: b.textColor } }))
  const a = Object.fromEntries(
    Object.entries(b.audio).filter(([k, v]) => (tl.audio as any)?.[k] !== v),
  ) as Partial<AudioMix>
  if (Object.keys(a).length) ops.push(o({ type: 'setAudio', label: 'Brand: sound', p: a }))
  return ops
}
export function applyBrand(): string {
  const b = loadBrand()
  if (!b)
    return 'You haven’t saved a brand kit yet. Style a video the way you like, then press “Save as my brand” in Effects.'
  const ops = brandOps(b)
  if (!ops.length) return `This video already matches “${b.name}”.`
  useEditor.getState().commit(ops)
  return `Done: applied your brand kit “${b.name}” (${ops.length} change${ops.length > 1 ? 's' : ''}). One undo takes it off.`
}

export function BrandKitCard() {
  const tl = useEditor(s => s.tl)
  const [kit, setKit] = useState<BrandKit | null>(loadBrand)
  const save = () => {
    const name = kit?.name ?? 'My brand'
    const k: BrandKit = {
      name,
      style: tl.cap.style,
      capLook: tl.cap.look ?? {},
      trans: tl.fx?.transAll ?? null,
      transMs: tl.fx?.transMs ?? null,
      look: tl.fx?.look ?? null,
      textColor: tl.texts?.find(t => t.color)?.color ?? null,
      audio: { studio: tl.audio?.studio, music: tl.audio?.music, musicVol: tl.audio?.musicVol },
      saved: Date.now(),
    }
    localStorage.setItem(KEY, JSON.stringify(k))
    setKit(k)
    toast.success('Saved as your brand kit', {
      description: 'Apply it to any video from here, or tell the AI “apply my brand”.',
    })
  }
  const chips = kit
    ? [
        captionPresets.find(p => p.id === kit.style)?.label + ' captions',
        kit.trans ? transitionInfo(kit.trans)?.label : 'Plain cuts',
        lookInfo(kit.look)?.label ?? 'Original colour',
        kit.audio.studio ? 'Studio sound' : null,
        kit.audio.music ? `${kit.audio.music} music` : null,
      ].filter(Boolean)
    : []
  return (
    <section className="px-4 py-4 border-b border-ink-700 bg-[linear-gradient(160deg,#18242A,transparent)]">
      <div className="flex items-center gap-2">
        <Palette size={14} className="text-lilac-400" />
        <h3 className="text-[13px] font-semibold text-fog-100">Brand kit</h3>
        {kit && (
          <input
            defaultValue={kit.name}
            aria-label="Brand kit name"
            onBlur={e => {
              const k = { ...kit, name: e.target.value.trim() || 'My brand' }
              localStorage.setItem(KEY, JSON.stringify(k))
              setKit(k)
            }}
            className="ml-auto w-28 h-6 rounded bg-transparent border border-transparent hover:border-ink-600 focus:border-accent-400 px-1.5 text-[12px] text-right outline-none"
          />
        )}
      </div>
      <p className="text-[12px] text-fog-500 mt-0.5 mb-2.5 leading-snug">
        {kit
          ? 'Your look, saved: put it on any video in one click.'
          : 'Style this video the way you like, then save it. Every next video gets the same look in one click.'}
      </p>
      {kit && (
        <div className="flex flex-wrap gap-1 mb-2.5">
          {chips.map(c => (
            <span
              key={c as string}
              className="rounded border border-ink-600 px-1.5 py-0.5 text-[11px] text-fog-300"
            >
              {c}
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-1.5">
        {kit && (
          <button
            onClick={() => toast(applyBrand())}
            className="h-8 px-3 rounded-md bg-accent-400 hover:bg-accent-300 text-ink-950 text-[12.5px] font-semibold inline-flex items-center gap-1.5"
          >
            <Wand2 size={13} />
            Apply my brand
          </button>
        )}
        <button
          onClick={save}
          className={clsx(
            'h-8 px-3 rounded-md text-[12.5px] font-medium inline-flex items-center gap-1.5',
            kit
              ? 'bg-ink-750 hover:bg-ink-700 text-fog-200'
              : 'bg-accent-400 hover:bg-accent-300 text-ink-950 font-semibold',
          )}
        >
          <Save size={13} />
          {kit ? 'Update from this video' : 'Save as my brand'}
        </button>
      </div>
    </section>
  )
}

/* ---------------- thumbnail ---------------- */
type Layout = 'left' | 'bottom' | 'huge'
const ACCENTS = ['#FFE14D', '#FF5C93', '#5CF2C3', '#7DD3FC', '#FF7B3D', '#FFFFFF']
function wrap(c: CanvasRenderingContext2D, words: string[], maxW: number) {
  const lines: string[][] = [[]]
  for (const w of words) {
    const L = lines[lines.length - 1]
    if (L.length && c.measureText([...L, w].join(' ')).width > maxW) lines.push([w])
    else L.push(w)
  }
  return lines
}
/** Draw a thumbnail: frame, scrim, a headline with one highlighted word. */
export function drawThumb(
  c: CanvasRenderingContext2D,
  W: number,
  H: number,
  frame: HTMLCanvasElement | null,
  text: string,
  accent: string,
  layout: Layout,
  hi: number,
) {
  if (frame) c.drawImage(frame, 0, 0, W, H)
  else {
    const g = c.createLinearGradient(0, 0, W, H)
    g.addColorStop(0, '#24414A')
    g.addColorStop(1, '#0B1518')
    c.fillStyle = g
    c.fillRect(0, 0, W, H)
  }
  const words = text.toUpperCase().split(/\s+/).filter(Boolean)
  if (!words.length) return
  let g: CanvasGradient
  if (layout === 'left') {
    g = c.createLinearGradient(0, 0, W * 0.75, 0)
    g.addColorStop(0, 'rgba(0,0,0,.82)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
  } else {
    g = c.createLinearGradient(0, H * 0.35, 0, H)
    g.addColorStop(0, 'rgba(0,0,0,0)')
    g.addColorStop(1, 'rgba(0,0,0,.85)')
  }
  c.fillStyle = g
  c.fillRect(0, 0, W, H)
  const maxW = layout === 'left' ? W * 0.55 : W * 0.9
  let px = layout === 'huge' ? H * 0.26 : H * 0.17
  c.font = FONT.impact(px)
  let lines = wrap(c, words, maxW)
  while ((lines.length > 3 || lines.some(l => c.measureText(l.join(' ')).width > maxW)) && px > 30) {
    px *= 0.92
    c.font = FONT.impact(px)
    lines = wrap(c, words, maxW)
  }
  const lh = px * 1.02,
    total = lines.length * lh
  let y = layout === 'left' ? (H - total) / 2 + px * 0.85 : H - total - H * 0.06 + px * 0.85
  c.textBaseline = 'alphabetic'
  c.lineJoin = 'round'
  let k = 0
  for (const L of lines) {
    const lineW = c.measureText(L.join(' ')).width
    let x = layout === 'left' ? W * 0.05 : (W - lineW) / 2
    for (const w of L) {
      const ww = c.measureText(w).width
      c.lineWidth = px * 0.12
      c.strokeStyle = '#000'
      c.strokeText(w, x, y)
      c.fillStyle = k === hi ? accent : '#FFFFFF'
      c.fillText(w, x, y)
      x += ww + c.measureText(' ').width
      k++
    }
    y += lh
  }
}

export function ThumbnailMaker() {
  const title = useEditor(s => s.title)
  const [text, setText] = useState(() =>
    (title || 'My video')
      .split(/[,:–—]/)[0]
      .trim()
      .slice(0, 40),
  )
  const [accent, setAccent] = useState(ACCENTS[0])
  const [layout, setLayout] = useState<Layout>('left')
  const [hi, setHi] = useState(1)
  const [frame, setFrame] = useState<HTMLCanvasElement | null>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const grab = () => {
    const f = frameGrab.current?.(1280, 720) ?? null
    setFrame(f)
    if (!f) toast('The player is still loading that frame. Try again in a second.')
  }
  useEffect(() => {
    const id = setTimeout(grab, 400)
    return () => clearTimeout(id)
  }, [])
  useEffect(() => {
    const c = cv.current?.getContext('2d')
    if (c) document.fonts.ready.then(() => drawThumb(c, 1280, 720, frame, text, accent, layout, hi))
  }, [frame, text, accent, layout, hi])
  const nWords = text.split(/\s+/).filter(Boolean).length
  const download = () =>
    cv.current?.toBlob(b => {
      if (!b) return
      const a = document.createElement('a')
      a.href = URL.createObjectURL(b)
      a.download = `${
        (title || 'thumbnail')
          .replace(/[^\w\- ]+/g, '')
          .trim()
          .replace(/\s+/g, '-')
          .slice(0, 50) || 'thumbnail'
      }-thumbnail.png`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    }, 'image/png')
  return (
    <section className="px-4 py-4 border-b border-ink-700">
      <div className="flex items-center gap-2">
        <ImageIcon size={14} className="text-accent-300" />
        <h3 className="text-[13px] font-semibold text-fog-100">Thumbnail</h3>
        <button
          onClick={grab}
          className="ml-auto text-[11.5px] text-fog-400 hover:text-fog-100"
          title="Use the frame at the playhead"
        >
          Use current frame
        </button>
      </div>
      <p className="text-[12px] text-fog-500 mt-0.5 mb-2.5 leading-snug">
        Move the playhead to a great face, then write 2 to 5 punchy words.
      </p>
      <canvas
        ref={cv}
        width={1280}
        height={720}
        aria-label="Thumbnail preview"
        className="w-full aspect-video rounded-md ring-1 ring-ink-700 bg-ink-850"
      />
      <input
        value={text}
        onChange={e => setText(e.target.value.slice(0, 60))}
        aria-label="Headline"
        placeholder="Headline"
        className="mt-2 w-full h-8 rounded-md bg-ink-800 border border-ink-600 px-2 text-[13px] font-semibold outline-none focus:border-accent-400"
      />
      <div className="mt-2 flex items-center gap-1.5 flex-wrap">
        {(['left', 'bottom', 'huge'] as Layout[]).map(l => (
          <button
            key={l}
            onClick={() => setLayout(l)}
            aria-pressed={layout === l}
            className={clsx(
              'h-7 px-2.5 rounded-md text-[12px] border capitalize',
              layout === l ? 'bg-fog-100 text-ink-950 border-fog-100' : 'border-ink-600 text-fog-300',
            )}
          >
            {l}
          </button>
        ))}
        <span className="w-px h-5 bg-ink-700 mx-0.5" />
        {ACCENTS.map(c => (
          <button
            key={c}
            onClick={() => setAccent(c)}
            aria-label={`Highlight ${c}`}
            className={clsx(
              'w-5 h-5 rounded-full',
              accent === c ? 'ring-2 ring-fog-100 ring-offset-2 ring-offset-ink-900' : 'ring-1 ring-ink-600',
            )}
            style={{ background: c }}
          />
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <label className="text-[11.5px] text-fog-500">Highlight word</label>
        <input
          type="range"
          min={0}
          max={Math.max(0, nWords - 1)}
          value={Math.min(hi, Math.max(0, nWords - 1))}
          onChange={e => setHi(+e.target.value)}
          aria-label="Which word is highlighted"
          className="flex-1 accent-[#FF7B3D]"
        />
        <button
          onClick={download}
          className="h-8 px-3 rounded-md bg-accent-400 hover:bg-accent-300 text-ink-950 text-[12.5px] font-semibold inline-flex items-center gap-1.5"
        >
          <Download size={13} />
          PNG
        </button>
      </div>
    </section>
  )
}
