// The creative layer of an edit: transitions at the cuts, caption looks, colour looks and text on screen.
// Shared by the preview (drawn on canvas) and the export (ffmpeg filters and ASS subtitles), so what you
// see while editing is what you get in the file.
import type { MediaIndex, Range } from './types'
import { keptIn, srcToTl } from './timeline'

/* ---------- transitions ---------- */
export const TRANSITIONS = [
  { id: 'dissolve', label: 'Dissolve', ms: 500, xfade: 'fade', hint: 'A soft cross-fade' },
  { id: 'dip', label: 'Dip to black', ms: 600, xfade: 'fadeblack', hint: 'Fade out and back in' },
  { id: 'flash', label: 'Flash', ms: 300, xfade: 'fadewhite', hint: 'A quick white flash, punchy' },
  { id: 'zoom', label: 'Zoom punch', ms: 450, xfade: 'zoomin', hint: 'Pushes into the next shot' },
  { id: 'slide', label: 'Slide', ms: 420, xfade: 'slideleft', hint: 'The next shot slides in' },
  { id: 'wipe', label: 'Wipe', ms: 420, xfade: 'wipeleft', hint: 'A clean edge sweeps across' },
  { id: 'blur', label: 'Blur', ms: 450, xfade: 'hblur', hint: 'Dreamy blur between shots' },
] as const
export type TransitionKind = (typeof TRANSITIONS)[number]['id']
export const TRANSITION_IDS = TRANSITIONS.map(t => t.id) as readonly string[]
export const transitionInfo = (k: string) => TRANSITIONS.find(t => t.id === k)

/* ---------- colour looks ---------- */
export const LOOKS = [
  {
    id: 'warm',
    label: 'Warm',
    hint: 'Golden, friendly skin tones',
    css: 'saturate(1.1) contrast(1.02)',
    tint: 'rgba(255,150,60,.16)',
    ff: 'colorbalance=rs=.07:gs=.02:bs=-.07:rm=.05:bm=-.05,eq=saturation=1.1',
  },
  {
    id: 'cool',
    label: 'Cool',
    hint: 'Crisp and modern',
    css: 'saturate(.95) contrast(1.04)',
    tint: 'rgba(70,150,255,.16)',
    ff: 'colorbalance=rs=-.05:bs=.08:rm=-.04:bm=.06,eq=contrast=1.04',
  },
  {
    id: 'vivid',
    label: 'Vivid',
    hint: 'Punchy colour that pops',
    css: 'saturate(1.38) contrast(1.07)',
    tint: null,
    ff: 'eq=saturation=1.38:contrast=1.07',
  },
  {
    id: 'cinematic',
    label: 'Cinematic',
    hint: 'Teal and orange with film bars',
    css: 'contrast(1.12) saturate(.9) brightness(.97)',
    tint: 'rgba(0,128,140,.14)',
    ff: 'eq=contrast=1.12:saturation=.9:brightness=-.02,colorbalance=rs=-.05:bs=.06:rh=.07:bh=-.06',
    bars: true,
  },
  {
    id: 'vintage',
    label: 'Vintage',
    hint: 'Faded film, warm highlights',
    css: 'sepia(.35) saturate(.85) contrast(.94) brightness(1.04)',
    tint: null,
    ff: 'curves=preset=vintage,eq=saturation=.85',
  },
  {
    id: 'mono',
    label: 'Mono',
    hint: 'Classic black and white',
    css: 'grayscale(1) contrast(1.14)',
    tint: null,
    ff: 'hue=s=0,eq=contrast=1.14',
  },
] as const
export type LookId = (typeof LOOKS)[number]['id']
export const LOOK_IDS = LOOKS.map(l => l.id) as readonly string[]
export const lookInfo = (k: string | null | undefined) => LOOKS.find(l => l.id === k)

/* ---------- captions ---------- */
export const CAPTION_STYLES = ['clean', 'bold', 'boxed', 'karaoke', 'pop', 'neon', 'minimal'] as const
export type CaptionPreset = (typeof CAPTION_STYLES)[number]
export type CapFont = 'sans' | 'display' | 'serif' | 'mono' | 'impact'
export type CapAnim = 'none' | 'highlight' | 'karaoke' | 'pop' | 'glow'
export interface CaptionLook {
  font: CapFont
  color: string
  accent: string
  pos: 'bottom' | 'middle' | 'top'
  size: 'S' | 'M' | 'L'
  upper: boolean
  box: boolean
  chunk: number
  anim: CapAnim
}
const PRESETS: Record<CaptionPreset, CaptionLook & { label: string; hint: string }> = {
  clean: {
    label: 'Clean',
    hint: 'Simple, readable lines',
    font: 'sans',
    color: '#FFFFFF',
    accent: '#FFFFFF',
    pos: 'bottom',
    size: 'M',
    upper: false,
    box: false,
    chunk: 0,
    anim: 'none',
  },
  bold: {
    label: 'Bold',
    hint: 'Big words, the spoken one lights up',
    font: 'display',
    color: '#FFFFFF',
    accent: '#FFD27A',
    pos: 'bottom',
    size: 'L',
    upper: false,
    box: false,
    chunk: 3,
    anim: 'highlight',
  },
  boxed: {
    label: 'Boxed',
    hint: 'White on a dark box, broadcast style',
    font: 'sans',
    color: '#FFFFFF',
    accent: '#FFFFFF',
    pos: 'bottom',
    size: 'M',
    upper: false,
    box: true,
    chunk: 0,
    anim: 'none',
  },
  karaoke: {
    label: 'Karaoke',
    hint: 'Words fill with colour as they are said',
    font: 'display',
    color: '#FFFFFF',
    accent: '#5CF2C3',
    pos: 'bottom',
    size: 'L',
    upper: false,
    box: false,
    chunk: 5,
    anim: 'karaoke',
  },
  pop: {
    label: 'Pop',
    hint: 'Each word bounces in, Shorts style',
    font: 'impact',
    color: '#FFFFFF',
    accent: '#FF5C93',
    pos: 'middle',
    size: 'L',
    upper: true,
    box: false,
    chunk: 3,
    anim: 'pop',
  },
  neon: {
    label: 'Neon',
    hint: 'Glowing words for a late-night feel',
    font: 'display',
    color: '#E9FDFF',
    accent: '#FF4FD8',
    pos: 'bottom',
    size: 'L',
    upper: false,
    box: false,
    chunk: 3,
    anim: 'glow',
  },
  minimal: {
    label: 'Minimal',
    hint: 'Small, elegant serif',
    font: 'serif',
    color: '#F4F1EA',
    accent: '#F4F1EA',
    pos: 'bottom',
    size: 'S',
    upper: false,
    box: false,
    chunk: 0,
    anim: 'none',
  },
}
export const captionPresets = CAPTION_STYLES.map(id => ({ id, ...PRESETS[id] }))
const HEX = /^#[0-9a-fA-F]{6}$/
/** The look a caption is drawn with: the preset, then the creator's own changes on top. */
export function resolveLook(style: string, over: Partial<CaptionLook> = {}, vertical = false): CaptionLook {
  const p = PRESETS[(style in PRESETS ? style : 'clean') as CaptionPreset]
  const { label: _l, hint: _h, ...base } = p
  const look = { ...base, ...over }
  // Shorts want big, short bursts of words
  if (vertical && look.chunk === 0) {
    const { label: _a, hint: _b, ...bold } = PRESETS.bold
    return { ...bold, ...pick(over, ['font', 'color', 'accent', 'upper']) }
  }
  return look
}
const pick = <T extends object>(o: T, keys: (keyof T)[]) =>
  Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]])) as Partial<T>
/** Checks a partial caption look; returns an error or null. */
export function lookError(l: Partial<CaptionLook>): string | null {
  if (!l || typeof l !== 'object') return 'Caption look is malformed.'
  const ok: Record<string, (v: any) => boolean> = {
    font: v => ['sans', 'display', 'serif', 'mono', 'impact'].includes(v),
    color: v => HEX.test(v),
    accent: v => HEX.test(v),
    pos: v => ['bottom', 'middle', 'top'].includes(v),
    size: v => ['S', 'M', 'L'].includes(v),
    upper: v => typeof v === 'boolean',
    box: v => typeof v === 'boolean',
    chunk: v => Number.isInteger(v) && v >= 0 && v <= 8,
    anim: v => ['none', 'highlight', 'karaoke', 'pop', 'glow'].includes(v),
  }
  for (const [k, v] of Object.entries(l)) {
    if (!ok[k]) return `Unknown caption setting “${k}”.`
    if (!ok[k](v)) return `Caption setting “${k}” has an invalid value.`
  }
  return null
}

export interface CueWord {
  text: string
  a: number
  b: number
}
/** One caption on screen, in timeline ms. */
export interface Cue {
  a: number
  b: number
  sent: number
  words: CueWord[]
}
/** Captions for a sequence, from the transcript plus the creator's caption edits. Shared by preview and export. */
/** tr: a translation of every line, which wins over the original words and edits */
export function captionCues(
  ix: MediaIndex,
  ranges: Range[],
  look: CaptionLook,
  edits: Record<number, string> = {},
  tr?: Record<number, string> | null,
): Cue[] {
  const cues: Cue[] = []
  for (const s of ix.sentences) {
    const kept = s.w.filter(w => keptIn(ranges, (w.s + w.e) / 2) && w.text !== '(speech)')
    if (!kept.length) continue
    let words: CueWord[] = kept.map(w => ({
      text: w.text,
      a: srcToTl(ranges, w.s),
      b: Math.max(srcToTl(ranges, w.s) + 60, srcToTl(ranges, w.e - 1)),
    }))
    const edit = tr?.[s.i] ?? edits[s.i]
    if (edit != null) {
      const toks = edit.split(/\s+/).filter(Boolean)
      if (!toks.length) continue
      if (toks.length === words.length) words = words.map((w, k) => ({ ...w, text: toks[k] }))
      else {
        // spread the edited words over the time the sentence is spoken
        const a = words[0].a,
          b = words[words.length - 1].b,
          step = (b - a) / toks.length
        words = toks.map((t, k) => ({ text: t, a: a + k * step, b: a + (k + 1) * step }))
      }
    }
    if (look.upper) words = words.map(w => ({ ...w, text: w.text.toUpperCase() }))
    if (look.chunk > 0) words = words.map(w => ({ ...w, text: w.text.replace(/[,.;:]$/, '') }))
    const groups =
      look.chunk > 0
        ? Array.from({ length: Math.ceil(words.length / look.chunk) }, (_, k) =>
            words.slice(k * look.chunk, (k + 1) * look.chunk),
          )
        : [words]
    for (const g of groups)
      cues.push({
        a: g[0].a,
        b: Math.max(g[g.length - 1].b, g[0].a + (look.chunk ? 300 : 500)),
        sent: s.i,
        words: g,
      })
  }
  // a cue stays up until the next one starts if the gap is short, so captions don't flicker
  for (let k = 0; k < cues.length - 1; k++) {
    const gap = cues[k + 1].a - cues[k].b
    if (gap > 0 && gap < 250) cues[k].b = cues[k + 1].a
    if (cues[k].b > cues[k + 1].a) cues[k].b = cues[k + 1].a
  }
  return cues
}
export const cueAt = (cues: Cue[], t: number) => {
  let lo = 0,
    hi = cues.length - 1
  while (lo <= hi) {
    const m = (lo + hi) >> 1
    if (cues[m].b <= t) lo = m + 1
    else if (cues[m].a > t) hi = m - 1
    else return cues[m]
  }
  return null
}

/* ---------- text on screen ---------- */
export const TEXT_KINDS = [
  { id: 'title', label: 'Title', hint: 'Big centred title over the shot' },
  { id: 'lower', label: 'Lower third', hint: 'Name and role, bottom left' },
  { id: 'callout', label: 'Callout', hint: 'A pill at the top: a stat, a tip, a joke' },
] as const
export type TextKind = (typeof TEXT_KINDS)[number]['id']
/** A piece of text on screen; at is source ms (it stays with the moment it belongs to), dur is ms. */
export interface TextOverlay {
  id: string
  kind: TextKind
  text: string
  sub?: string
  at: number
  dur: number
  color?: string
}
export function textError(t: Partial<TextOverlay>, duration: number, partial = false): string | null {
  const has = (k: keyof TextOverlay) => t[k] !== undefined
  if (!partial || has('kind')) if (!TEXT_KINDS.some(k => k.id === t.kind)) return 'Unknown kind of text.'
  if (!partial || has('text'))
    if (typeof t.text !== 'string' || !t.text.trim() || t.text.length > 120)
      return 'Text must be 1–120 characters.'
  if (has('sub') && (typeof t.sub !== 'string' || t.sub.length > 120))
    return 'The second line must be under 120 characters.'
  if (!partial || has('at'))
    if (!(typeof t.at === 'number' && Number.isFinite(t.at) && t.at >= 0 && t.at <= duration))
      return 'Text is outside the recording.'
  if (!partial || has('dur'))
    if (!(typeof t.dur === 'number' && t.dur >= 500 && t.dur <= 30000))
      return 'Text must stay on screen between half a second and 30 seconds.'
  if (has('color') && !HEX.test(t.color!)) return 'Text colour must be a hex colour.'
  return null
}

/* ---------- the creative state ---------- */
/** transMs: one length for every transition, overriding each kind's own (null: each kind's default) */
export interface Fx {
  trans: Record<string, TransitionKind>
  transAll: TransitionKind | null
  look: LookId | null
  transMs?: number | null
}
export const defaultFx = (): Fx => ({ trans: {}, transAll: null, look: null })

export interface Seam {
  k: number
  at: number
  kind: TransitionKind
  ms: number
}
/** The transitions in a sequence, with where they land on its timeline. "All cuts" applies only where something was removed; splits stay seamless unless chosen. */
export function seamTransitions(ranges: Range[], fx: Fx | undefined): Seam[] {
  if (!fx) return []
  const out: Seam[] = []
  let acc = 0
  for (let k = 0; k < ranges.length; k++) {
    if (k > 0) {
      const own = fx.trans[String(ranges[k].s)]
      const kind = own ?? (ranges[k].s - ranges[k - 1].e > 5 ? fx.transAll : null)
      const info = kind && transitionInfo(kind)
      const room = Math.min(ranges[k].e - ranges[k].s, ranges[k - 1].e - ranges[k - 1].s)
      if (info && room > 400)
        out.push({
          k,
          at: acc,
          kind: info.id,
          ms: Math.max(120, Math.min(fx.transMs ?? info.ms, room - 200)),
        })
    }
    acc += ranges[k].e - ranges[k].s
  }
  return out
}

/* ---------- caption languages ---------- */
export const LANGUAGES = [
  'Hindi',
  'Spanish',
  'French',
  'German',
  'Portuguese',
  'Italian',
  'Japanese',
  'Korean',
  'Chinese',
  'Arabic',
  'Russian',
  'Indonesian',
  'Turkish',
  'Bengali',
  'Tamil',
  'Urdu',
] as const
export interface CaptionTranslation {
  lang: string
  lines: Record<number, string>
}
