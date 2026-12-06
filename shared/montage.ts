/* Make one video from many clips and photos. The creator uploads the pieces and writes what they want
   ("a 30 second travel reel, upbeat, vertical"); a plan says which part of each clip to use, how long each
   photo stays and how it moves, the order, the transition, the colour look, music and a title.
   The plan comes from the AI when one is configured and is always checked here; without an AI the rules
   below make a sensible plan from the prompt. The pieces are joined into one source video and the plan's
   creative choices become ordinary edits (one AI run), so everything stays editable and undoable. */
import type { NewOp } from './timeline'
import { LOOK_IDS, TRANSITION_IDS, type LookId, type TransitionKind } from './fx'

export interface MontageFile {
  id: string
  name: string
  kind: 'video' | 'photo'
  /** video length in ms (0 for photos) */
  dur: number
  w: number
  h: number
  hasAudio: boolean
  /** share of the clip with sound above the noise floor (0..1): high means someone is talking */
  speech: number
  /** what is in it, from the vision model (empty without one) */
  desc: string[]
  /** shot changes inside a video, ms */
  scenes: number[]
}
export type Motion = 'in' | 'out' | 'left' | 'right' | 'none'
export const MOTIONS: Motion[] = ['in', 'out', 'left', 'right', 'none']
export type Aspect = '16:9' | '9:16' | '1:1'
export const ASPECTS: Record<Aspect, [number, number]> = {
  '16:9': [1920, 1080],
  '9:16': [1080, 1920],
  '1:1': [1080, 1080],
}

export interface Piece {
  file: string
  /** the part of a video to use (ms); for a photo s = 0 and e = how long it stays */
  s: number
  e: number
  /** photos: slow zoom or pan (Ken Burns) */
  motion: Motion
  /** keep the clip's own sound (speech); otherwise only the music plays under it */
  audio: boolean
  /** an optional caption on screen for this piece */
  caption?: string
}
export interface MontagePlan {
  title: string | null
  aspect: Aspect
  pieces: Piece[]
  transition: TransitionKind | null
  transMs: number | null
  look: LookId | null
  music: 'lofi' | 'ambient' | null
  musicVol: number
  /** speech captions (only useful when clips have talking) */
  captions: boolean
  /** one or two sentences on the choices, shown to the creator */
  summary: string
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))
export const pieceDur = (p: Piece) => p.e - p.s

/** What the prompt asks for, read with simple rules (also used to fill gaps in an AI plan). */
export function readPrompt(prompt: string) {
  const t = prompt.toLowerCase()
  const secs = /(\d+(?:\.\d+)?)\s*(?:s\b|sec|second)/.exec(t),
    mins = /(\d+(?:\.\d+)?)\s*(?:m\b|min|minute)/.exec(t)
  const target = secs ? Number(secs[1]) * 1000 : mins ? Number(mins[1]) * 60000 : null
  const aspect: Aspect | null = /vertical|portrait|reel|short|tiktok|story|9:16/.test(t)
    ? '9:16'
    : /square|1:1|instagram post/.test(t)
      ? '1:1'
      : /landscape|youtube|16:9|widescreen/.test(t)
        ? '16:9'
        : null
  const calm = /calm|slow|relax|peace|gentle|soft|wedding|memor|nostalg|emotional|romantic|sad/.test(t)
  const energetic = /energ|upbeat|fast|hype|exciting|party|sport|action|dynamic|punchy/.test(t)
  const noMusic = /no music|without music|keep (the )?(original )?sound/.test(t)
  const noTrans = /no transition|hard cut|jump cut|straight cut/.test(t)
  const look: LookId | null = /black and white|b&w|monochrome/.test(t)
    ? 'mono'
    : /cinematic|film|movie/.test(t)
      ? 'cinematic'
      : /vintage|retro|old|nostalg/.test(t)
        ? 'vintage'
        : /warm|golden|sunset|cosy|cozy/.test(t)
          ? 'warm'
          : /vivid|colourful|colorful|bright|pop/.test(t)
            ? 'vivid'
            : /cool|blue|modern|tech/.test(t)
              ? 'cool'
              : null
  const titleM =
    /title[d]?\s*(?:it\s*)?["“']([^"”']{1,80})["”']/.exec(prompt) ??
    /called\s*["“']([^"”']{1,80})["”']/.exec(prompt)
  const reverse = /reverse order|newest first|last to first/.test(t)
  return {
    target,
    aspect,
    calm,
    energetic,
    noMusic,
    noTrans,
    look,
    title: titleM ? titleM[1].trim() : null,
    reverse,
  }
}

/** A plan made by rules alone: the files in the order given, each clip trimmed to its share of the length,
 *  photos held for a few seconds with alternating slow moves, a transition and music to match the mood. */
export function rulePlan(files: MontageFile[], prompt: string): MontagePlan {
  const r = readPrompt(prompt)
  const list = r.reverse ? [...files].reverse() : files
  const videos = list.filter(f => f.kind === 'video'),
    photos = list.filter(f => f.kind === 'photo')
  const photoMs = r.calm ? 4000 : r.energetic ? 2200 : 3000
  const natural = videos.reduce((a, f) => a + f.dur, 0) + photos.length * photoMs
  const target =
    r.target ?? Math.min(natural, Math.max(15000, Math.min(90000, list.length * (r.energetic ? 2500 : 4000))))
  // photos keep their time (scaled a little if the target is tight); clips share what is left, in proportion to their length
  const photoEach = clamp(
    photos.length ? Math.min(photoMs, (target * 0.6) / photos.length) : photoMs,
    1200,
    6000,
  )
  const forVideo = Math.max(videos.length * 1500, target - photoEach * photos.length)
  const vTotal = videos.reduce((a, f) => a + f.dur, 0) || 1
  let k = 0
  const pieces: Piece[] = list.map(f => {
    if (f.kind === 'photo')
      return {
        file: f.id,
        s: 0,
        e: Math.round(photoEach),
        motion: (['in', 'out', 'left', 'right'] as Motion[])[k++ % 4],
        audio: false,
      }
    const len = clamp(Math.round(forVideo * (f.dur / vTotal)), Math.min(f.dur, 1500), f.dur)
    const s = bestStart(f, len)
    return { file: f.id, s, e: s + len, motion: 'none', audio: f.hasAudio && f.speech > 0.45 }
  })
  const talking = pieces.some(p => p.audio)
  return {
    title: r.title,
    aspect: r.aspect ?? guessAspect(files),
    pieces,
    transition: r.noTrans ? null : r.energetic ? 'zoom' : r.calm ? 'dissolve' : 'dissolve',
    transMs: r.calm ? 800 : r.energetic ? 300 : null,
    look: r.look,
    music: r.noMusic ? null : r.calm ? 'ambient' : 'lofi',
    musicVol: talking ? 0.35 : 0.7,
    captions: talking,
    summary: '',
  }
}

/** Where to start a trimmed window in a clip: just after the first shot change that leaves room, else a third of the way in. */
export function bestStart(f: MontageFile, len: number) {
  if (len >= f.dur) return 0
  const room = f.dur - len
  const sc = f.scenes.find(t => t > 300 && t <= room)
  return Math.round(sc ?? room * 0.33)
}
/** Most of the pieces are portrait: make a vertical video; mostly square: square; else landscape. */
export function guessAspect(files: MontageFile[]): Aspect {
  let tall = 0,
    sq = 0
  for (const f of files) {
    const r = f.w / (f.h || 1)
    if (r < 0.85) tall++
    else if (r < 1.15) sq++
  }
  return tall > files.length / 2 ? '9:16' : sq > files.length / 2 ? '1:1' : '16:9'
}

/** Check a plan from the AI against the files: unknown files dropped, windows kept inside each clip, photo
 *  times and moves made valid, unknown looks and transitions removed. Anything missing comes from the rules. */
export function cleanPlan(raw: any, files: MontageFile[], prompt: string): MontagePlan {
  const base = rulePlan(files, prompt)
  if (!raw || typeof raw !== 'object') return base
  const byId = new Map(files.map(f => [f.id, f]))
  const pieces: Piece[] = []
  for (const x of Array.isArray(raw.pieces) ? raw.pieces : []) {
    const f = byId.get(String(x?.file))
    if (!f) continue
    if (f.kind === 'photo') {
      const d = clamp(Math.round(Number(x.dur ?? x.e ?? 3000)) || 3000, 1000, 8000)
      pieces.push({
        file: f.id,
        s: 0,
        e: d,
        motion: MOTIONS.includes(x.motion) ? x.motion : 'in',
        audio: false,
        ...(cap(x.caption) ? { caption: cap(x.caption) } : {}),
      })
    } else {
      let s = clamp(Math.round(Number(x.s) || 0), 0, Math.max(0, f.dur - 500)),
        e = clamp(Math.round(Number(x.e) || f.dur), s + 500, f.dur)
      if (e - s < 500) {
        s = 0
        e = f.dur
      }
      pieces.push({
        file: f.id,
        s,
        e,
        motion: 'none',
        audio: x.audio === undefined ? f.hasAudio && f.speech > 0.45 : !!x.audio && f.hasAudio,
        ...(cap(x.caption) ? { caption: cap(x.caption) } : {}),
      })
    }
  }
  if (!pieces.length) return base
  const tr =
    raw.transition === null || raw.transition === 'none'
      ? null
      : TRANSITION_IDS.includes(raw.transition)
        ? raw.transition
        : base.transition
  const asp = (['16:9', '9:16', '1:1'] as Aspect[]).includes(raw.aspect) ? raw.aspect : base.aspect
  return {
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 80) : base.title,
    aspect: readPrompt(prompt).aspect ?? asp,
    pieces,
    transition: tr,
    transMs: Number.isFinite(raw.transMs) ? clamp(raw.transMs, 150, 2000) : base.transMs,
    look:
      raw.look === null || raw.look === 'natural' ? null : LOOK_IDS.includes(raw.look) ? raw.look : base.look,
    music:
      raw.music === null || raw.music === 'none'
        ? null
        : raw.music === 'lofi' || raw.music === 'ambient'
          ? raw.music
          : base.music,
    musicVol: Number.isFinite(raw.musicVol) ? clamp(raw.musicVol, 0, 1) : base.musicVol,
    captions: typeof raw.captions === 'boolean' ? raw.captions : pieces.some(p => p.audio),
    summary: typeof raw.summary === 'string' ? raw.summary.slice(0, 400) : '',
  }
}
const cap = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : '')

/** Where each piece starts in the joined video, and where the last one ends. */
export function pieceStarts(plan: MontagePlan) {
  const out: number[] = []
  let acc = 0
  for (const p of plan.pieces) {
    out.push(acc)
    acc += pieceDur(p)
  }
  return { starts: out, total: acc }
}

/** The plan's creative choices as edits on the joined video: one clip per piece (split at each join),
 *  a transition at every join, the look, the music, the title and any captions on screen. */
export function montageOps(plan: MontagePlan, runId: string, starts: number[], total: number): NewOp[] {
  const ops: NewOp[] = []
  const op = (o: any) => ops.push({ author: 'agent', runId, ...o } as NewOp)
  for (const at of starts.slice(1)) op({ type: 'split', label: 'Montage: a clip per piece', p: { at } })
  if (plan.transition) {
    if (plan.transMs)
      op({ type: 'setTransitionLength', label: 'Montage: transition length', p: { ms: plan.transMs } })
    for (const at of starts.slice(1))
      op({
        type: 'setTransition',
        label: `Montage: ${plan.transition} between pieces`,
        p: { at, kind: plan.transition },
      })
  }
  if (plan.look) op({ type: 'setLook', label: `Montage: ${plan.look} colour`, p: { look: plan.look } })
  if (plan.music)
    op({
      type: 'setAudio',
      label: `Montage: ${plan.music} music`,
      p: { music: plan.music, musicVol: plan.musicVol },
    })
  op({
    type: 'captionsOn',
    label: plan.captions ? 'Montage: captions on' : 'Montage: no speech captions',
    p: { on: plan.captions },
  })
  if (plan.title)
    op({
      type: 'addText',
      label: 'Montage: title',
      p: {
        id: 'mt_title',
        kind: 'title',
        text: plan.title,
        at: 0,
        dur: Math.min(3500, Math.max(1500, (starts[1] ?? total) - 200)),
      },
    })
  const same = (a: string, b: string) =>
    a
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ') ===
    b
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
  plan.pieces.forEach((p, k) => {
    // the AI sometimes repeats the title as the first caption: it's on screen already
    if (!p.caption || (plan.title && same(p.caption, plan.title))) return
    const d = pieceDur(p)
    op({
      type: 'addText',
      label: 'Montage: caption on screen',
      p: {
        id: `mt_cap${k}`,
        kind: 'callout',
        text: p.caption,
        at: starts[k] + Math.min(300, d / 4),
        dur: Math.max(800, Math.min(d - 300, 4000)),
      },
    })
  })
  return ops
}

/** The prompt the AI plans with: the creator's words and what is in each file. */
export function planPrompt(files: MontageFile[], prompt: string) {
  const lines = files.map((f, i) =>
    f.kind === 'photo'
      ? `${i + 1}. id ${f.id}: PHOTO "${f.name}", ${f.w}x${f.h}${f.desc.length ? `. Shows: ${f.desc[0]}` : ''}`
      : `${i + 1}. id ${f.id}: VIDEO "${f.name}", ${(f.dur / 1000).toFixed(1)} s, ${f.w}x${f.h}, ${f.hasAudio ? (f.speech > 0.45 ? 'someone talking' : 'background sound') : 'no sound'}${
          f.scenes.length
            ? `, shot changes at ${f.scenes
                .slice(0, 8)
                .map(t => (t / 1000).toFixed(1) + ' s')
                .join(', ')}`
            : ''
        }${f.desc.length ? `. Shows: ${f.desc.map((d, k) => `[${k}] ${d}`).join(' ')}` : ''}`,
  )
  return `The creator uploaded ${files.length} files, in this order:\n${lines.join('\n')}\n\nWhat they want: ${prompt.trim() || '(nothing specific: make a good short video from these)'}`
}

export const PLAN_SYSTEM = `You are a video editor assembling a short video from a creator's clips and photos. Decide the order, which part of each clip to use, how long each photo stays and how it moves, the transition, colour look and music. Follow the creator's request (length, mood, order, format). Use every file unless the request says otherwise or one clearly doesn't fit; you may use a long clip more than once (different parts). Keep the parts of clips where something happens; keep a clip's own sound only when someone is talking.
Reply with JSON only:
{"title": "<short title or null>", "aspect": "16:9"|"9:16"|"1:1",
 "pieces": [{"file": "<file id>", "s": <start ms, videos>, "e": <end ms, videos>, "dur": <ms, photos, 1500-6000>, "motion": "in"|"out"|"left"|"right"|"none" (photos), "audio": true|false (videos), "caption": "<optional short text on screen, or omit>"}],
 "transition": one of ${JSON.stringify(TRANSITION_IDS)} or null, "transMs": <150-2000 or null>, "look": one of ${JSON.stringify(LOOK_IDS)} or null,
 "music": "lofi"|"ambient"|null, "musicVol": <0-1>, "captions": <true when clips have talking worth captioning>,
 "summary": "<one or two sentences to the creator on what you made>"}`
