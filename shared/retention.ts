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

export interface RetPoint {
  t: number
  pct: number
}
export interface Dip {
  a: number
  b: number
  lost: number
  reason: 'hook' | 'drag' | 'stale'
  why: string
  fix: string
}
export interface Retention {
  points: RetPoint[]
  end: number
  avg: number
  dips: Dip[]
}

const STEP = 1000
const GREETING =
  /^\s*(hi|hey|hello|yo|welcome|what'?s up|so+|okay|ok|alright|um+|uh+|today|in this video|before we (start|begin)|don'?t forget)\b/i
const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

/** Baseline share of viewers lost per second at time t (seconds): steep at first, flattening after a minute. */
const base = (s: number) => 0.0016 + 0.009 * Math.exp(-s / 12)

/** k: how much faster (above 1) or slower than the model this creator's viewers really leave, from calibrate() */
export function retention(ix: MediaIndex, st: TimelineState, k = 1): Retention {
  const v1 = st.v1
  const dur = seqDur(v1)
  if (dur < 5000) return { points: [], end: 100, avg: 100, dips: [] }
  const pace = pacing(ix, v1)
  const dragAt = (t: number) => pace.windows.find(w => t >= w.a && t < w.b)?.drag ?? 0

  // things that change the picture, on the edited timeline
  const changes = [0, ...v1.slice(1).map(iv => srcToTl(v1, iv.s))]
  for (const b of st.broll ?? [])
    if (keptIn(v1, b.anchor)) {
      const a = srcToTl(v1, b.anchor)
      changes.push(a, a + b.dur)
    }
  for (const x of st.texts ?? []) if (keptIn(v1, x.at)) changes.push(srcToTl(v1, x.at))
  changes.sort((a, b) => a - b)
  const sinceChange = (t: number) => {
    let last = 0
    for (const c of changes) {
      if (c > t) break
      last = c
    }
    return t - last
  }

  // the hook: what the first kept words are, and how long until anyone speaks
  const words = ix.source === 'segments' ? [] : ix.words.filter(w => keptIn(v1, (w.s + w.e) / 2))
  const first = words[0]
  const firstAt = first ? srcToTl(v1, first.s) : 0
  const opening = words
    .filter(w => srcToTl(v1, w.s) < 6000)
    .map(w => w.text)
    .join(' ')
  const greet = GREETING.test(opening)
  const lead = words.length ? firstAt : 0
  const hookWeak = (greet ? 0.6 : 0) + Math.min(1, Math.max(0, lead - 800) / 2500)

  const points: RetPoint[] = [{ t: 0, pct: 100 }]
  const excess: { t: number; x: number; why: Dip['reason'] }[] = []
  let alive = 1
  for (let t = STEP; t <= dur + STEP - 1; t += STEP) {
    const at = Math.min(t, dur) - STEP / 2
    const s = at / 1000
    const hook = at < 8000 ? 0.012 * hookWeak * (1 - at / 8000) : 0
    const drag = 0.007 * dragAt(at)
    const idle = sinceChange(at)
    const stale = idle > 15000 ? Math.min(0.003, (0.0003 * (idle - 15000)) / 1000) : 0
    const h = (base(s) + hook + drag + stale) * k
    alive *= 1 - (h * (Math.min(t, dur) - (t - STEP))) / 1000
    points.push({ t: Math.min(t, dur), pct: Math.round(alive * 1000) / 10 })
    const top = Math.max(hook, drag, stale)
    excess.push({
      t: t - STEP,
      x: hook + drag + stale,
      why: top === hook ? 'hook' : top === drag ? 'drag' : 'stale',
    })
  }
  const end = points[points.length - 1].pct
  const avg = Math.round(points.reduce((x, p) => x + p.pct, 0) / points.length)

  // dips: runs where the extra loss rate is high, worst first
  const pctAt = (t: number) => points.find(p => p.t >= t)?.pct ?? end
  const dips: Dip[] = []
  for (let i = 0; i < excess.length; i++) {
    if (excess[i].x < 0.0028) continue
    let j = i
    while (
      j + 1 < excess.length &&
      j - i < 19 &&
      excess[j + 1].x >= 0.0025 &&
      excess[j + 1].why === excess[i].why
    )
      j++ // a dip is at most 20 s, so a fix stays local
    const a = excess[i].t,
      b = Math.min(dur, excess[j].t + STEP)
    const why = excess[i].why
    const extra = excess.slice(i, j + 1).reduce((x, e) => x + e.x, 0) * pctAt(a)
    i = j
    if (b - a < 2000 || extra < 0.6) continue
    const src = (ms: number) => fmt(tlToSrc(v1, ms))
    const say =
      why === 'hook'
        ? {
            why: greet
              ? 'The video opens with a greeting instead of the point.'
              : `Nobody speaks for the first ${(lead / 1000).toFixed(1)} s.`,
            fix: 'Rewrite the opening so the video starts on its strongest line: cut the greeting or lead-in and suggest a hook from the transcript.',
          }
        : why === 'drag'
          ? {
              why: 'This stretch is slow (pauses, fillers or dead air).',
              fix: `Tighten the slow stretch from ${src(a)} to ${src(b)}. Keep the meaning.`,
            }
          : {
              why: `Nothing has changed on screen for ${Math.round(sinceChange(b - 1) / 1000)} s by ${fmt(b)}.`,
              fix: `Add a B-roll cutaway or an on-screen title somewhere between ${src(a)} and ${src(b)} to give the eye something new.`,
            }
    dips.push({ a, b, lost: Math.round(extra * 10) / 10, reason: why, ...say })
  }
  dips.sort((x, y) => y.lost - x.lost)
  return { points, end, avg, dips: dips.slice(0, 4).sort((x, y) => x.a - y.a) }
}

/* Real numbers: an audience-retention export (YouTube Studio: Analytics > Engagement > Audience retention >
   export, or any two columns of position and % still watching). It is used two ways: drawn over the estimate
   for the video it came from, and to calibrate the model (one factor for how fast this creator's viewers
   really leave compared with the model), which then shapes the estimate for every video. */
export interface RealCurve {
  /** position as a share of the video (0..1) and % of viewers still watching */ points: {
    f: number
    pct: number
  }[]
  source: string
}

const num = (x: string) => {
  const t = x.trim().replace(/^"|"$/g, '').replace('%', '').trim()
  if (/^\d+:\d{1,2}(:\d{1,2})?$/.test(t)) return t.split(':').reduce((a, b) => a * 60 + Number(b), 0)
  const v = Number(t.replace(',', '.'))
  return Number.isFinite(v) ? v : NaN
}
/** Read a retention export. Returns null with a reason when it can't. */
export function parseRetention(text: string): RealCurve | { error: string } {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
  if (lines.length < 3) return { error: 'That has fewer than three rows. Paste or upload the whole export.' }
  const sep = lines[0].includes('\t') ? '\t' : lines[0].includes(';') && !lines[0].includes(',') ? ';' : ','
  const cells = (l: string) => l.split(sep)
  const head = cells(lines[0]).map(h => h.toLowerCase())
  const hasHead = head.some(h => Number.isNaN(num(h)))
  let pi = 0,
    ri = 1
  if (hasHead) {
    const find = (re: RegExp) => head.findIndex(h => re.test(h))
    pi = find(/position|time|second|moment|%\s*of video|elapsed/)
    if (pi < 0) pi = 0
    ri = find(/absolute/)
    if (ri < 0) ri = find(/retention|audience|watching|viewers|remaining|still/)
    if (ri < 0 || ri === pi) ri = pi === 0 ? 1 : 0
  }
  const rows = (hasHead ? lines.slice(1) : lines)
    .map(cells)
    .map(c => ({ x: num(c[pi] ?? ''), y: num(c[ri] ?? '') }))
    .filter(r => Number.isFinite(r.x) && Number.isFinite(r.y))
    .sort((a, b) => a.x - b.x)
  if (rows.length < 3) return { error: 'Couldn’t find a column of positions and a column of percentages.' }
  const xMax = rows[rows.length - 1].x,
    yMax = Math.max(...rows.map(r => r.y))
  // positions: a share (0..1), a percentage (0..100) or seconds; retention: a share or a percentage
  const xs =
    xMax <= 1.001
      ? 1
      : (xMax <= 100.001 && hasHead && /%|percent/.test(head[pi])) ||
          (xMax <= 100.001 && rows.length >= 50 && Math.abs(xMax - 100) < 2)
        ? 100
        : xMax
  const ys = yMax <= 3 ? 100 : 1
  const points = rows.map(r => ({ f: Math.min(1, r.x / xs), pct: Math.round(r.y * ys * 10) / 10 }))
  if (points.some(p => p.pct < 0 || p.pct > 300))
    return { error: 'The percentages don’t look like audience retention.' }
  return { points, source: hasHead ? head[ri] : 'column 2' }
}

/** The real curve at a share of the video, by straight lines between its points. */
export function realAt(c: RealCurve, f: number) {
  const p = c.points
  if (f <= p[0].f) return p[0].pct
  for (let i = 1; i < p.length; i++)
    if (p[i].f >= f) {
      const a = p[i - 1],
        b = p[i]
      return a.pct + (b.pct - a.pct) * ((f - a.f) / (b.f - a.f || 1))
    }
  return p[p.length - 1].pct
}

/** Find the factor that makes the model's curve for this edit fit the real one best. Both curves are compared
 *  relative to where they start (YouTube's can start above 100% from people rewatching the opening). */
export function calibrate(ix: MediaIndex, st: TimelineState, real: RealCurve) {
  const r0 = realAt(real, 0) || 100
  const err = (k: number) => {
    const m = retention(ix, st, k)
    const dur = m.points[m.points.length - 1]?.t || 1
    let e = 0,
      n = 0
    for (const p of m.points) {
      if (p.t === 0) continue
      const d = p.pct - (realAt(real, p.t / dur) / r0) * 100
      e += d * d
      n++
    }
    return n ? Math.sqrt(e / n) : Infinity
  }
  let best = 1,
    bestE = err(1)
  const before = bestE
  for (let k = 0.25; k <= 4.001; k += 0.05) {
    const e = err(k)
    if (e < bestE) {
      bestE = e
      best = k
    }
  }
  return {
    k: Math.round(best * 100) / 100,
    before: Math.round(before * 10) / 10,
    after: Math.round(bestE * 10) / 10,
  }
}
