/* The viewer drop-off curve: an ESTIMATE of how many viewers are still watching at each moment of the edit.
   It is a model, not analytics. It follows the shape most talking-head videos show (a steep first half-minute,
   then a slow slide) and bends it with what is actually in the edit:
   - the hook: a greeting, a long lead-in, or silence before the first word loses people in the first seconds;
   - drag: the pacing map's slow windows (silence, long pauses, fillers, false starts, slow talk);
   - staleness: a long stretch where nothing changes on screen (no cut, B-roll, title or transition).
   Each stretch where the curve falls faster than the baseline is a dip, with its reason and a fix to try. */
import type { MediaIndex } from './types'
import type { TimelineState } from './timeline'
import { keptIn, seqDur, srcToTl, tlToSrc } from './timeline'
import { pacing } from './pacing'

export interface RetPoint { t: number; pct: number }
export interface Dip { a: number; b: number; lost: number; reason: 'hook' | 'drag' | 'stale'; why: string; fix: string }
export interface Retention { points: RetPoint[]; end: number; avg: number; dips: Dip[] }

const STEP = 1000
const GREETING = /^\s*(hi|hey|hello|yo|welcome|what'?s up|so+|okay|ok|alright|um+|uh+|today|in this video|before we (start|begin)|don'?t forget)\b/i
const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

/** Baseline share of viewers lost per second at time t (seconds): steep at first, flattening after a minute. */
const base = (s: number) => 0.0016 + 0.009 * Math.exp(-s / 12)

export function retention(ix: MediaIndex, st: TimelineState): Retention {
  const v1 = st.v1; const dur = seqDur(v1)
  if (dur < 5000) return { points: [], end: 100, avg: 100, dips: [] }
  const pace = pacing(ix, v1)
  const dragAt = (t: number) => pace.windows.find(w => t >= w.a && t < w.b)?.drag ?? 0

  // things that change the picture, on the edited timeline
  const changes = [0, ...v1.slice(1).map(iv => srcToTl(v1, iv.s))]
  for (const b of st.broll ?? []) if (keptIn(v1, b.anchor)) { const a = srcToTl(v1, b.anchor); changes.push(a, a + b.dur) }
  for (const x of st.texts ?? []) if (keptIn(v1, x.at)) changes.push(srcToTl(v1, x.at))
  changes.sort((a, b) => a - b)
  const sinceChange = (t: number) => { let last = 0; for (const c of changes) { if (c > t) break; last = c } return t - last }

  // the hook: what the first kept words are, and how long until anyone speaks
  const words = ix.source === 'segments' ? [] : ix.words.filter(w => keptIn(v1, (w.s + w.e) / 2))
  const first = words[0]; const firstAt = first ? srcToTl(v1, first.s) : 0
  const opening = words.filter(w => srcToTl(v1, w.s) < 6000).map(w => w.text).join(' ')
  const greet = GREETING.test(opening); const lead = words.length ? firstAt : 0
  const hookWeak = (greet ? 0.6 : 0) + Math.min(1, Math.max(0, lead - 800) / 2500)

  const points: RetPoint[] = [{ t: 0, pct: 100 }]
  const excess: { t: number; x: number; why: Dip['reason'] }[] = []
  let alive = 1
  for (let t = STEP; t <= dur + STEP - 1; t += STEP) {
    const at = Math.min(t, dur) - STEP / 2; const s = at / 1000
    const hook = at < 8000 ? 0.012 * hookWeak * (1 - at / 8000) : 0
    const drag = 0.007 * dragAt(at)
    const idle = sinceChange(at); const stale = idle > 15000 ? Math.min(0.003, 0.0003 * (idle - 15000) / 1000) : 0
    const h = base(s) + hook + drag + stale
    alive *= 1 - h * (Math.min(t, dur) - (t - STEP)) / 1000
    points.push({ t: Math.min(t, dur), pct: Math.round(alive * 1000) / 10 })
    const top = Math.max(hook, drag, stale)
    excess.push({ t: t - STEP, x: hook + drag + stale, why: top === hook ? 'hook' : top === drag ? 'drag' : 'stale' })
  }
  const end = points[points.length - 1].pct
  const avg = Math.round(points.reduce((x, p) => x + p.pct, 0) / points.length)

  // dips: runs where the extra loss rate is high, worst first
  const pctAt = (t: number) => points.find(p => p.t >= t)?.pct ?? end
  const dips: Dip[] = []
  for (let i = 0; i < excess.length; i++) {
    if (excess[i].x < 0.0028) continue
    let j = i; while (j + 1 < excess.length && j - i < 19 && excess[j + 1].x >= 0.0025 && excess[j + 1].why === excess[i].why) j++ // a dip is at most 20 s, so a fix stays local
    const a = excess[i].t, b = Math.min(dur, excess[j].t + STEP); const why = excess[i].why
    const extra = excess.slice(i, j + 1).reduce((x, e) => x + e.x, 0) * pctAt(a)
    i = j
    if (b - a < 2000 || extra < 0.6) continue
    const src = (ms: number) => fmt(tlToSrc(v1, ms))
    const say = why === 'hook'
      ? { why: greet ? 'The video opens with a greeting instead of the point.' : `Nobody speaks for the first ${(lead / 1000).toFixed(1)} s.`, fix: 'Rewrite the opening so the video starts on its strongest line: cut the greeting or lead-in and suggest a hook from the transcript.' }
      : why === 'drag'
        ? { why: 'This stretch is slow (pauses, fillers or dead air).', fix: `Tighten the slow stretch from ${src(a)} to ${src(b)}. Keep the meaning.` }
        : { why: `Nothing has changed on screen for ${Math.round(sinceChange(b - 1) / 1000)} s by ${fmt(b)}.`, fix: `Add a B-roll cutaway or an on-screen title somewhere between ${src(a)} and ${src(b)} to give the eye something new.` }
    dips.push({ a, b, lost: Math.round(extra * 10) / 10, reason: why, ...say })
  }
  dips.sort((x, y) => y.lost - x.lost)
  return { points, end, avg, dips: dips.slice(0, 4).sort((x, y) => x.a - y.a) }
}
