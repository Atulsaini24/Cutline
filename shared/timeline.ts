// The timeline is never edited directly. Every change, human or AI, is a typed operation in an
// append-only log; the current timeline is the result of replaying the active part of the log.
// Shared by the browser (optimistic apply) and the server (authoritative validation).
import type { Range } from './types'
import { MAIN, sortCuts, type Angle, type CamCut, type Cams } from './multicam'
import {
  CAPTION_STYLES,
  LOOK_IDS,
  TRANSITION_IDS,
  defaultFx,
  lookError,
  textError,
  type CaptionLook,
  type CaptionPreset,
  type CaptionTranslation,
  type Fx,
  type LookId,
  type TextOverlay,
  type TransitionKind,
} from './fx'

export type Author = 'user' | 'agent'
export interface By {
  author: Author
  runId: string | null
  id: string
  split?: boolean
}
/** A clip on the main timeline: a source range, how fast it plays, and (if moved) where it sits in the order.
 *  Clips play in order of their key (pos when moved, else their source start), so moving one never edits the others. */
export interface Interval {
  s: number
  e: number
  leftBy: By | null
  speed?: number
  pos?: number
}
/** An extra audio clip (voice-over, your own music), anchored to a moment in the source like B-roll. */
export interface AudioClip {
  id: string
  asset: string
  name: string
  anchor: number
  dur: number
  vol: number
}
export interface Removed {
  s: number
  e: number
  by: By
}
export interface BrollClip {
  id: string
  asset: string
  anchor: number
  dur: number
  by?: By
}
export interface Short {
  id: string
  title: string
  hook: string
  score: number
  ranges: Range[]
  dur: number
  runId?: string | null
}
export type CaptionStyle = CaptionPreset
export interface Marker {
  id: string
  at: number
  label: string
}
/** The sound of the edit: Studio sound (cleanup EQ, compression, levelling) and a music bed that ducks under speech. */
export interface AudioMix {
  studio: boolean
  music: string | null
  musicVol: number
}
export const MUSIC_IDS = ['lofi', 'ambient'] as const
export const defaultAudio = (): AudioMix => ({ studio: false, music: null, musicVol: 0.5 })

export interface TimelineState {
  duration: number
  v1: Interval[]
  removed: Removed[]
  broll: BrollClip[]
  cap: {
    on: boolean
    style: CaptionStyle
    edits: Record<number, string>
    /** where each edited sentence was (source ms, its middle), so edits follow it if the transcript is redone */ anch?: Record<
      number,
      number
    >
    look?: Partial<CaptionLook>
    tr?: CaptionTranslation | null
  }
  shorts: Short[]
  markers: Marker[]
  audio: AudioMix
  /** transitions and the colour look */
  fx: Fx
  /** titles, lower thirds and callouts */
  texts: TextOverlay[]
  /** extra audio track */
  audioClips?: AudioClip[]
  /** multi-cam: extra camera angles and which one is on screen when (see shared/multicam.ts) */
  cams?: Cams
}

export type TimelineOp =
  | { type: 'cut'; p: { s: number; e: number } }
  | { type: 'moveClip'; p: { s: number; e: number; before: number | null } }
  | { type: 'setSpeed'; p: { s: number; e: number; speed: number } }
  | { type: 'addAudio'; p: AudioClip }
  | { type: 'updateAudio'; p: { id: string; anchor?: number; vol?: number } }
  | { type: 'removeAudio'; p: { id: string } }
  | { type: 'addAngle'; p: { angle: Angle } }
  | { type: 'updateAngle'; p: { id: string; offset?: number; name?: string } }
  | { type: 'removeAngle'; p: { id: string } }
  | { type: 'setCams'; p: { cuts: CamCut[] } }
  | { type: 'camCut'; p: CamCut }
  | { type: 'deleteClip'; p: { s: number; e: number } }
  | { type: 'split'; p: { at: number } }
  | { type: 'trim'; p: { oldS: number; oldE: number; s: number; e: number } }
  | { type: 'restore'; p: { s: number; e: number } }
  | { type: 'addBroll'; p: BrollClip }
  | { type: 'removeBroll'; p: { id: string } }
  | { type: 'moveBroll'; p: { id: string; anchor: number } }
  | { type: 'captionEdit'; p: { sent: number; text: string; at?: number } }
  | { type: 'captionStyle'; p: { style: CaptionStyle } }
  | { type: 'captionsOn'; p: { on: boolean } }
  | { type: 'addShorts'; p: { shorts: Short[] } }
  | { type: 'removeShort'; p: { id: string } }
  | { type: 'addMarker'; p: Marker }
  | { type: 'removeMarker'; p: { id: string } }
  | { type: 'setState'; p: { state: TimelineState } }
  | { type: 'revertRun'; p: { runId: string } }
  | { type: 'revertOps'; p: { ids: string[] } }
  | { type: 'setAudio'; p: Partial<AudioMix> }
  | { type: 'setTransition'; p: { at: number; kind: TransitionKind | null } }
  | { type: 'setTransitionAll'; p: { kind: TransitionKind | null } }
  | { type: 'setTransitionLength'; p: { ms: number | null } }
  | { type: 'captionLook'; p: Partial<CaptionLook> }
  | { type: 'captionTranslate'; p: { tr: CaptionTranslation | null } }
  | { type: 'setLook'; p: { look: LookId | null } }
  | { type: 'addText'; p: TextOverlay }
  | { type: 'updateText'; p: Partial<TextOverlay> & { id: string } }
  | { type: 'removeText'; p: { id: string } }

export type OpRecord = TimelineOp & {
  id: string
  version: number
  author: Author
  runId?: string | null
  label: string
  at: number
  /** the account that made it, in shared projects */ by?: string
}
export type NewOp = TimelineOp & { author: Author; runId?: string | null; label: string }

export const OP_TYPES = [
  'cut',
  'deleteClip',
  'split',
  'trim',
  'restore',
  'addBroll',
  'removeBroll',
  'moveBroll',
  'captionEdit',
  'captionStyle',
  'captionsOn',
  'addShorts',
  'removeShort',
  'addMarker',
  'removeMarker',
  'setState',
  'revertRun',
  'revertOps',
  'setAudio',
  'setTransition',
  'setTransitionAll',
  'setTransitionLength',
  'captionLook',
  'captionTranslate',
  'setLook',
  'addText',
  'updateText',
  'removeText',
  'moveClip',
  'setSpeed',
  'addAudio',
  'updateAudio',
  'removeAudio',
  'addAngle',
  'updateAngle',
  'removeAngle',
  'setCams',
  'camCut',
] as const

export const initState = (duration: number): TimelineState => ({
  duration,
  v1: duration > 0 ? [{ s: 0, e: duration, leftBy: null }] : [],
  removed: [],
  broll: [],
  cap: { on: true, style: 'clean', edits: {} },
  shorts: [],
  markers: [],
  audio: defaultAudio(),
  fx: defaultFx(),
  texts: [],
})

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o))

/** what a piece of a clip keeps: its speed, and its place in the order if the clip was moved */
const rest = (iv: Interval, from: number): Partial<Interval> => ({
  ...(iv.speed ? { speed: iv.speed } : {}),
  ...(iv.pos != null ? { pos: iv.pos + (from - iv.s) * 1e-7 } : {}),
})
export const keyOf = (iv: Interval) => iv.pos ?? iv.s
const byKey = (a: Interval, b: Interval) => keyOf(a) - keyOf(b)
function cutRange(st: TimelineState, s: number, e: number, by: By) {
  const out: Interval[] = []
  let did = false
  for (const iv of st.v1) {
    if (e <= iv.s || s >= iv.e) {
      out.push(iv)
      continue
    }
    did = true
    if (iv.s < s) out.push({ ...iv, e: s })
    if (iv.e > e) out.push({ ...rest(iv, e), s: e, e: iv.e, leftBy: by })
  }
  if (did) {
    const nx = out.find(iv => iv.s >= e)
    if (nx) nx.leftBy = by
    st.removed.push({ s, e, by })
  }
  st.v1 = out
  return did
}
function restoreRange(st: TimelineState, s: number, e: number, by: By) {
  let pieces: Range[] = [{ s, e }]
  for (const iv of st.v1) {
    const np: Range[] = []
    for (const p of pieces) {
      if (p.e <= iv.s || p.s >= iv.e) {
        np.push(p)
        continue
      }
      if (p.s < iv.s) np.push({ s: p.s, e: iv.s })
      if (p.e > iv.e) np.push({ s: iv.e, e: p.e })
    }
    pieces = np
  }
  pieces.filter(p => p.e - p.s > 20).forEach(p => st.v1.push({ s: p.s, e: p.e, leftBy: by }))
  st.v1.sort(byKey)
  // where a restore closes a gap completely, the clips join again (deliberate splits stay split)
  const merged: Interval[] = []
  for (const iv of st.v1) {
    const L = merged[merged.length - 1]
    if (
      L &&
      Math.abs(L.e - iv.s) < 2 &&
      !iv.leftBy?.split &&
      (L.speed ?? 1) === (iv.speed ?? 1) &&
      L.pos == null &&
      iv.pos == null
    )
      L.e = iv.e
    else merged.push({ ...iv })
  }
  st.v1 = merged
}

export function applyOp(st: TimelineState, op: OpRecord) {
  const by: By = { author: op.author, runId: op.runId ?? null, id: op.id }
  switch (op.type) {
    case 'cut':
    case 'deleteClip':
      cutRange(st, op.p.s, op.p.e, by)
      break
    case 'split': {
      const k = st.v1.findIndex(iv => iv.s < op.p.at && op.p.at < iv.e)
      if (k >= 0) {
        const iv = st.v1[k]
        st.v1.splice(
          k,
          1,
          { ...iv, e: op.p.at },
          { ...rest(iv, op.p.at), s: op.p.at, e: iv.e, leftBy: { ...by, split: true } },
        )
      }
      break
    }
    case 'trim': {
      const { oldS, oldE, s, e } = op.p
      const iv = st.v1.find(x => x.s === oldS && x.e === oldE)
      if (!iv) break
      if (s > oldS) cutRange(st, oldS, s, by)
      else if (s < oldS) iv.s = s
      const iv2 = st.v1.find(x => x.e === oldE)
      if (iv2) {
        if (e < oldE) cutRange(st, e, oldE, by)
        else if (e > oldE) iv2.e = e
      }
      break
    }
    case 'restore':
      restoreRange(st, op.p.s, op.p.e, by)
      break
    case 'moveClip': {
      const k = st.v1.findIndex(x => x.s === op.p.s && x.e === op.p.e)
      if (k < 0) break
      const [iv] = st.v1.splice(k, 1)
      const at = op.p.before == null ? st.v1.length : st.v1.findIndex(x => x.s === op.p.before)
      const j = at < 0 ? st.v1.length : at
      const prev = st.v1[j - 1],
        next = st.v1[j]
      const a = prev ? keyOf(prev) : next ? keyOf(next) - 2000 : 0,
        b = next ? keyOf(next) : a + 2000
      st.v1.splice(j, 0, { ...iv, pos: (a + b) / 2, leftBy: by })
      if (next) next.leftBy = by
      break
    }
    case 'setSpeed': {
      const iv = st.v1.find(x => x.s === op.p.s && x.e === op.p.e)
      if (iv) {
        if (op.p.speed === 1) delete iv.speed
        else iv.speed = op.p.speed
      }
      break
    }
    case 'addAudio':
      st.audioClips = [...(st.audioClips ?? []), { ...op.p }]
      break
    case 'updateAudio': {
      const c = (st.audioClips ?? []).find(x => x.id === op.p.id)
      if (c) {
        if (op.p.anchor != null) c.anchor = op.p.anchor
        if (op.p.vol != null) c.vol = op.p.vol
      }
      break
    }
    case 'removeAudio':
      st.audioClips = (st.audioClips ?? []).filter(x => x.id !== op.p.id)
      break
    case 'addAngle': {
      const c = st.cams ?? { angles: [], cuts: [] }
      st.cams = { ...c, angles: [...c.angles, { ...op.p.angle }] }
      break
    }
    case 'updateAngle': {
      const a = st.cams?.angles.find(x => x.id === op.p.id)
      if (a) {
        if (op.p.offset != null) a.offset = op.p.offset
        if (op.p.name) a.name = op.p.name
      }
      break
    }
    case 'removeAngle':
      if (st.cams) {
        const angles = st.cams.angles.filter(x => x.id !== op.p.id)
        st.cams = { angles, cuts: sortCuts(st.cams.cuts.filter(c => c.cam !== op.p.id)) }
      }
      break
    case 'setCams':
      if (st.cams) st.cams = { ...st.cams, cuts: sortCuts(op.p.cuts) }
      break
    case 'camCut':
      if (st.cams)
        st.cams = {
          ...st.cams,
          cuts: sortCuts([...st.cams.cuts.filter(c => Math.abs(c.at - op.p.at) > 40), op.p]),
        }
      break
    case 'addBroll':
      st.broll.push({ ...op.p, by })
      break
    case 'removeBroll':
      st.broll = st.broll.filter(b => b.id !== op.p.id)
      break
    case 'moveBroll': {
      const b = st.broll.find(x => x.id === op.p.id)
      if (b) b.anchor = op.p.anchor
      break
    }
    case 'captionEdit':
      st.cap.edits[op.p.sent] = op.p.text
      if (typeof op.p.at === 'number') (st.cap.anch ??= {})[op.p.sent] = op.p.at
      break
    case 'captionStyle':
      st.cap.style = op.p.style
      st.cap.look = {}
      break
    case 'captionsOn':
      st.cap.on = op.p.on
      break
    case 'addShorts':
      op.p.shorts.forEach(x => st.shorts.push({ ...x, runId: op.runId ?? null }))
      break
    case 'removeShort':
      st.shorts = st.shorts.filter(x => x.id !== op.p.id)
      break
    case 'addMarker':
      st.markers.push(op.p)
      st.markers.sort((a, b) => a.at - b.at)
      break
    case 'removeMarker':
      st.markers = st.markers.filter(m => m.id !== op.p.id)
      break
    case 'setState': {
      const c = clone(op.p.state)
      Object.assign(st, c, {
        duration: st.duration,
        audio: c.audio ?? st.audio ?? defaultAudio(),
        fx: c.fx ?? st.fx ?? defaultFx(),
        texts: c.texts ?? st.texts ?? [],
      })
      break
    }
    case 'revertRun':
    case 'revertOps':
      break
    case 'setAudio':
      st.audio = { ...(st.audio ?? defaultAudio()), ...op.p }
      break
    case 'setTransition': {
      const t = { ...st.fx.trans }
      if (op.p.kind) t[String(op.p.at)] = op.p.kind
      else if (st.fx.transAll) t[String(op.p.at)] = 'none' as TransitionKind
      else delete t[String(op.p.at)]
      st.fx = { ...st.fx, trans: t }
      break
    }
    case 'setTransitionAll':
      st.fx = { ...st.fx, trans: {}, transAll: op.p.kind }
      break
    case 'setTransitionLength':
      st.fx = { ...st.fx, transMs: op.p.ms }
      break
    case 'captionLook':
      st.cap.look = { ...(st.cap.look ?? {}), ...op.p }
      break
    case 'captionTranslate':
      st.cap.tr = op.p.tr
      break
    case 'setLook':
      st.fx = { ...st.fx, look: op.p.look }
      break
    case 'addText':
      st.texts.push({ ...op.p })
      st.texts.sort((a, b) => a.at - b.at)
      break
    case 'updateText': {
      const t = st.texts.find(x => x.id === op.p.id)
      if (t) Object.assign(t, op.p)
      st.texts.sort((a, b) => a.at - b.at)
      break
    }
    case 'removeText':
      st.texts = st.texts.filter(x => x.id !== op.p.id)
      break
  }
}

export function replay(log: OpRecord[], cursor: number, duration: number) {
  const active = log.slice(0, cursor)
  const reverted = new Set(
    active
      .filter(o => o.type === 'revertRun')
      .map(o => (o as Extract<TimelineOp, { type: 'revertRun' }>).p.runId),
  )
  // single edits taken back by description ("undo the music change"), later edits kept
  const revertedOps = new Set(
    active.flatMap(o =>
      o.type === 'revertOps' ? (o as Extract<TimelineOp, { type: 'revertOps' }>).p.ids : [],
    ),
  )
  const st = initState(duration)
  for (const op of active) {
    if ((op.runId && reverted.has(op.runId)) || revertedOps.has(op.id)) continue
    applyOp(st, op)
  }
  return { state: st, reverted }
}

/* ---------- validation: every op, especially agent ops, is checked before it lands ---------- */
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
const camOk = (st: TimelineState, c: CamCut) =>
  !!c &&
  num(c.at) &&
  c.at >= 0 &&
  c.at <= st.duration &&
  (c.cam === MAIN || !!st.cams?.angles.some(a => a.id === c.cam))
const rangeOk = (s: number, e: number, d: number) => num(s) && num(e) && s >= 0 && e <= d + 1 && s < e
export function validateOp(st: TimelineState, op: NewOp, log: OpRecord[] = []): string | null {
  const d = st.duration
  if (!OP_TYPES.includes(op.type as any)) return `Unknown operation “${op.type}”.`
  if (typeof op.label !== 'string' || !op.label) return 'Every operation needs a label.'
  switch (op.type) {
    case 'cut':
    case 'deleteClip':
    case 'restore': {
      if (!rangeOk(op.p.s, op.p.e, d))
        return `Range ${op.p.s}–${op.p.e} ms is outside the recording or empty.`
      if (op.type !== 'restore' && !st.v1.some(iv => op.p.e > iv.s && op.p.s < iv.e))
        return 'That range is already cut.'
      if (op.type === 'restore' && st.v1.some(iv => iv.s <= op.p.s && iv.e >= op.p.e))
        return 'That range is already on the timeline.'
      return null
    }
    case 'split':
      return st.v1.some(iv => iv.s < op.p.at && op.p.at < iv.e) ? null : 'Split point is not inside a clip.'
    case 'moveClip': {
      if (!st.v1.some(x => x.s === op.p.s && x.e === op.p.e)) return 'The clip being moved no longer exists.'
      if (op.p.before != null && (!st.v1.some(x => x.s === op.p.before) || op.p.before === op.p.s))
        return 'Move needs the start of another clip, or null for the end.'
      return null
    }
    case 'setSpeed':
      return st.v1.some(x => x.s === op.p.s && x.e === op.p.e) &&
        num(op.p.speed) &&
        op.p.speed >= 0.5 &&
        op.p.speed <= 2
        ? null
        : 'Speed must be between 0.5× and 2× on an existing clip.'
    case 'addAudio':
      return typeof op.p.id === 'string' &&
        typeof op.p.asset === 'string' &&
        /^[\w-]{4,40}$/.test(op.p.asset) &&
        typeof op.p.name === 'string' &&
        num(op.p.anchor) &&
        op.p.anchor >= 0 &&
        op.p.anchor <= d &&
        num(op.p.dur) &&
        op.p.dur > 0 &&
        num(op.p.vol) &&
        op.p.vol >= 0 &&
        op.p.vol <= 2 &&
        !(st.audioClips ?? []).some(c => c.id === op.p.id)
        ? null
        : 'The audio clip is malformed.'
    case 'updateAudio':
      return (st.audioClips ?? []).some(c => c.id === op.p.id) &&
        (op.p.anchor == null || (num(op.p.anchor) && op.p.anchor >= 0 && op.p.anchor <= d)) &&
        (op.p.vol == null || (num(op.p.vol) && op.p.vol >= 0 && op.p.vol <= 2))
        ? null
        : 'That audio clip does not exist, or the change is invalid.'
    case 'removeAudio':
      return (st.audioClips ?? []).some(c => c.id === op.p.id) ? null : 'That audio clip does not exist.'
    case 'addAngle': {
      const a = op.p?.angle
      return a &&
        typeof a.id === 'string' &&
        /^ang_[\w-]{4,30}$/.test(a.id) &&
        typeof a.name === 'string' &&
        a.name.length <= 80 &&
        num(a.offset) &&
        Math.abs(a.offset) < 24 * 3600_000 &&
        num(a.dur) &&
        a.dur > 0 &&
        num(a.conf) &&
        !(st.cams?.angles ?? []).some(x => x.id === a.id) &&
        (st.cams?.angles.length ?? 0) < 4
        ? null
        : 'The camera angle is malformed, or there are already four.'
    }
    case 'updateAngle':
      return st.cams?.angles.some(a => a.id === op.p.id) &&
        (op.p.offset == null || (num(op.p.offset) && Math.abs(op.p.offset) < 24 * 3600_000)) &&
        (op.p.name == null ||
          (typeof op.p.name === 'string' && op.p.name.trim().length > 0 && op.p.name.length <= 80))
        ? null
        : 'That camera angle does not exist, or the change is invalid.'
    case 'removeAngle':
      return st.cams?.angles.some(a => a.id === op.p.id) ? null : 'That camera angle does not exist.'
    case 'setCams':
      return st.cams?.angles.length &&
        Array.isArray(op.p.cuts) &&
        op.p.cuts.length <= 5000 &&
        op.p.cuts.every(c => camOk(st, c))
        ? null
        : 'A camera switch is invalid.'
    case 'camCut':
      return st.cams?.angles.length && camOk(st, op.p) ? null : 'Add a camera angle first, then switch to it.'
    case 'trim': {
      const k = st.v1.findIndex(x => x.s === op.p.oldS && x.e === op.p.oldE)
      if (k < 0) return 'The clip being trimmed no longer exists. The timeline changed underneath.'
      if (!rangeOk(op.p.s, op.p.e, d)) return 'Trimmed clip would be empty or outside the recording.'
      if (st.v1.some((o, j) => j !== k && op.p.s < o.e && op.p.e > o.s))
        return 'Trim would overlap another clip.'
      return null
    }
    case 'addBroll':
      return num(op.p.anchor) &&
        op.p.anchor >= 0 &&
        op.p.anchor <= d &&
        num(op.p.dur) &&
        op.p.dur > 0 &&
        op.p.dur < 60000
        ? null
        : 'B-roll needs a valid position and a length under a minute.'
    case 'moveBroll':
      return st.broll.some(b => b.id === op.p.id) && num(op.p.anchor) && op.p.anchor >= 0 && op.p.anchor <= d
        ? null
        : 'That B-roll clip does not exist.'
    case 'removeBroll':
      return st.broll.some(b => b.id === op.p.id) ? null : 'That B-roll clip does not exist.'
    case 'captionEdit':
      return Number.isInteger(op.p.sent) &&
        op.p.sent >= 0 &&
        typeof op.p.text === 'string' &&
        op.p.text.length < 500
        ? null
        : 'Caption edit is malformed.'
    case 'captionStyle':
      return (CAPTION_STYLES as readonly string[]).includes(op.p.style) ? null : 'Unknown caption style.'
    case 'captionsOn':
      return typeof op.p.on === 'boolean' ? null : 'captionsOn needs true or false.'
    case 'addShorts':
      return Array.isArray(op.p.shorts) &&
        op.p.shorts.every(s => s.ranges?.length && s.ranges.every(r => rangeOk(r.s, r.e, d)))
        ? null
        : 'A Short has an invalid range.'
    case 'removeShort':
      return st.shorts.some(s => s.id === op.p.id) ? null : 'That Short does not exist.'
    case 'addMarker':
      return num(op.p.at) && op.p.at >= 0 && op.p.at <= d ? null : 'Marker is outside the recording.'
    case 'removeMarker':
      return st.markers.some(m => m.id === op.p.id) ? null : 'That marker does not exist.'
    case 'setState':
      return op.p.state && Array.isArray(op.p.state.v1) && op.p.state.v1.every(iv => rangeOk(iv.s, iv.e, d))
        ? null
        : 'Snapshot is malformed.'
    case 'revertRun':
      return log.some(o => o.runId === op.p.runId) ? null : 'That AI run does not exist.'
    case 'revertOps':
      return Array.isArray(op.p.ids) &&
        op.p.ids.length > 0 &&
        op.p.ids.length <= 500 &&
        op.p.ids.every(
          id =>
            typeof id === 'string' &&
            log.some(o => o.id === id && o.type !== 'revertOps' && o.type !== 'revertRun'),
        )
        ? null
        : 'Those edits do not exist.'
    case 'setAudio': {
      const a = op.p ?? {}
      if (a.studio !== undefined && typeof a.studio !== 'boolean') return 'Studio sound needs true or false.'
      if (a.music !== undefined && a.music !== null && !(MUSIC_IDS as readonly string[]).includes(a.music))
        return `Unknown music “${a.music}”.`
      if (a.musicVol !== undefined && !(num(a.musicVol) && a.musicVol >= 0 && a.musicVol <= 1))
        return 'Music level must be between 0 and 1.'
      return Object.keys(a).length ? null : 'Nothing to change in the audio.'
    }
    case 'setTransition':
      return num(op.p.at) &&
        op.p.at >= 0 &&
        op.p.at <= d &&
        (op.p.kind === null || TRANSITION_IDS.includes(op.p.kind))
        ? null
        : 'Unknown transition, or the cut is outside the recording.'
    case 'setTransitionAll':
      return op.p.kind === null || TRANSITION_IDS.includes(op.p.kind) ? null : 'Unknown transition.'
    case 'setTransitionLength':
      return op.p.ms === null || (num(op.p.ms) && op.p.ms >= 150 && op.p.ms <= 2000)
        ? null
        : 'Transition length must be between 0.15 and 2 seconds.'
    case 'captionLook':
      return Object.keys(op.p ?? {}).length ? lookError(op.p) : 'Nothing to change in the captions.'
    case 'captionTranslate': {
      const tr = op.p.tr
      if (tr === null) return null
      if (
        !tr ||
        typeof tr.lang !== 'string' ||
        !tr.lang.trim() ||
        tr.lang.length > 40 ||
        typeof tr.lines !== 'object'
      )
        return 'Translation is malformed.'
      const lines = Object.entries(tr.lines)
      return lines.length <= 5000 &&
        lines.every(([k, v]) => Number.isInteger(+k) && typeof v === 'string' && v.length <= 600)
        ? null
        : 'Translation has a bad line.'
    }
    case 'setLook':
      return op.p.look === null || LOOK_IDS.includes(op.p.look) ? null : 'Unknown colour look.'
    case 'addText':
      return typeof op.p.id === 'string' && op.p.id && !st.texts.some(t => t.id === op.p.id)
        ? textError(op.p, d)
        : 'Text needs a new id.'
    case 'updateText':
      return st.texts.some(t => t.id === op.p.id) ? textError(op.p, d, true) : 'That text does not exist.'
    case 'removeText':
      return st.texts.some(t => t.id === op.p.id) ? null : 'That text does not exist.'
  }
  return null
}

/* ---------- sequence mapping ---------- */
/** how long a clip lasts on the timeline */
export const clipDur = (iv: Range) => (iv.e - iv.s) / (iv.speed ?? 1)
export const seqDur = (r: Range[]) => r.reduce((a, iv) => a + clipDur(iv), 0)
export function tlToSrc(r: Range[], t: number) {
  let acc = 0
  for (const iv of r) {
    const d = clipDur(iv)
    if (t < acc + d) return iv.s + (t - acc) * (iv.speed ?? 1)
    acc += d
  }
  const L = r[r.length - 1]
  return L ? L.e - 1 : 0
}
/** Where a source moment plays on the timeline. A moment that was cut maps to where the next kept source plays.
 *  Clips may be out of source order (moved) or sped up, so every clip is looked at. */
export function srcToTl(r: Range[], ms: number) {
  let acc = 0,
    next: { s: number; at: number } | null = null
  for (const iv of r) {
    if (ms >= iv.s && ms < iv.e) return acc + (ms - iv.s) / (iv.speed ?? 1)
    if (iv.s > ms && (!next || iv.s < next.s)) next = { s: iv.s, at: acc }
    acc += clipDur(iv)
  }
  return next ? next.at : acc
}
export function keptIn(r: Range[], ms: number) {
  for (const iv of r) if (ms >= iv.s && ms < iv.e) return true
  return false
}
export function removedBy(st: TimelineState, ms: number): By | null {
  for (let k = st.removed.length - 1; k >= 0; k--) {
    const x = st.removed[k]
    if (ms >= x.s && ms < x.e) return x.by
  }
  return null
}
export function keptPieces(st: TimelineState, s: number, e: number) {
  const out: Range[] = []
  for (const iv of st.v1) {
    const a = Math.max(s, iv.s),
      b = Math.min(e, iv.e)
    if (b - a > 40) out.push({ s: a, e: b })
  }
  return out
}
/** The source gap just before clip k: what was removed at that seam. */
export function gapBefore(st: TimelineState, k: number): Range | null {
  if (k <= 0 || k >= st.v1.length) return null
  const a = st.v1[k - 1].e,
    b = st.v1[k].s
  return b - a > 5 ? { s: a, e: b } : null
}

/** Caption edits keyed by the sentence they belong to now. An edit made while the transcript was still being
 *  processed is pinned to where its sentence was; when the full transcript renumbers the sentences, it moves to
 *  whichever sentence covers that moment, instead of landing on a different line. */
export function capEdits(
  st: Pick<TimelineState, 'cap'>,
  sents: { s: number; e: number }[],
): Record<number, string> {
  const { edits, anch } = st.cap
  if (!anch || !sents.length) return edits
  const out: Record<number, string> = {}
  for (const [k, v] of Object.entries(edits)) {
    const a = anch[Number(k)]
    if (a == null) {
      if (!(Number(k) in out)) out[Number(k)] = v
      continue
    }
    let j = 0
    while (j + 1 < sents.length && sents[j + 1].s <= a) j++
    out[j] = v
  }
  return out
}

/** The part of an edit between timeline times a and b, as clips (speed kept): for rendering one moment exactly. */
export function windowRanges<T extends { s: number; e: number; speed?: number }>(
  v1: T[],
  a: number,
  b: number,
): T[] {
  const out: T[] = []
  let t = 0
  for (const iv of v1) {
    const sp = iv.speed ?? 1,
      d = (iv.e - iv.s) / sp,
      t0 = t,
      t1 = t + d
    t = t1
    if (t1 <= a || t0 >= b) continue
    const s = iv.s + Math.max(0, a - t0) * sp,
      e = iv.e - Math.max(0, t1 - b) * sp
    if (e - s >= 40) out.push({ ...iv, s: Math.round(s), e: Math.round(e) })
  }
  return out
}
