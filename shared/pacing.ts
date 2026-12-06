// The pacing map: where a viewer is likely to drift off, measured on the edit as it stands.
// The sequence is read in 4-second windows. Each window gets a "drag" score from 0 (tight) to 1 (slow) from:
//   silence      - how much of the window nobody is speaking
//   a long gap   - the longest silence inside it
//   fillers      - um, uh, you know
//   retakes      - false starts and pre-roll chatter still on the timeline
//   slow talk    - words per minute well under a normal conversational pace
// The overall pace score is 100 minus the average drag, scaled, and the worst stretches are the slow spots.
import type { MediaIndex, Range } from './types'
import { keptIn, seqDur, srcToTl } from './timeline'

export interface PaceWindow {
  a: number
  b: number
  drag: number
}
export interface SlowSpot {
  a: number
  b: number
  drag: number
  reasons: string[]
}
export interface Pacing {
  windows: PaceWindow[]
  score: number
  spots: SlowSpot[]
}

const W = 4000
const clamp = (x: number) => Math.max(0, Math.min(1, x))

export function pacing(ix: MediaIndex, ranges: Range[]): Pacing {
  const dur = seqDur(ranges)
  if (dur < W || !ix.words.length || ix.source === 'segments') return { windows: [], score: 0, spots: [] }
  const tags = new Map(ix.sentences.map(s => [s.i, s.tag]))
  // kept words, placed on the edited timeline
  const words = ix.words
    .filter(w => keptIn(ranges, (w.s + w.e) / 2))
    .map(w => {
      const a = srcToTl(ranges, w.s),
        b = Math.max(a + 60, srcToTl(ranges, w.e - 1))
      return { a, b, filler: w.filler, retake: !!tags.get(w.sent) }
    })
  const n = Math.ceil(dur / W)
  const stats = Array.from({ length: n }, (_, i) => ({
    a: i * W,
    b: Math.min(dur, (i + 1) * W),
    speech: 0,
    words: 0,
    fillers: 0,
    retake: 0,
    gap: 0,
  }))
  let lastEnd = 0
  for (const w of words) {
    // the silence before this word counts in every window it covers
    if (w.a - lastEnd > 0)
      for (let k = Math.floor(lastEnd / W); k <= Math.min(n - 1, Math.floor(w.a / W)); k++) {
        const s = stats[k]
        s.gap = Math.max(s.gap, Math.min(w.a, s.b) - Math.max(lastEnd, s.a))
      }
    lastEnd = Math.max(lastEnd, w.b)
    for (let k = Math.floor(w.a / W); k <= Math.min(n - 1, Math.floor((w.b - 1) / W)); k++) {
      const s = stats[k]
      const o = Math.min(w.b, s.b) - Math.max(w.a, s.a)
      if (o <= 0) continue
      s.speech += o
      if (w.retake) s.retake += o
      if (w.a >= s.a) {
        s.words++
        if (w.filler) s.fillers++
      }
    }
  }
  // trailing silence after the last word
  for (let k = Math.floor(lastEnd / W); k < n; k++) {
    const s = stats[k]
    s.gap = Math.max(s.gap, s.b - Math.max(lastEnd, s.a))
  }

  const windows = stats.map(s => {
    const len = s.b - s.a,
      silence = 1 - s.speech / len
    const wpm = s.words / (len / 60000)
    const part = {
      silence: 0.45 * clamp((silence - 0.3) / 0.5),
      pause: 0.3 * clamp((s.gap - 900) / 1600),
      fillers: 0.22 * clamp(s.fillers / 2.5),
      retake: 0.4 * clamp((s.retake / len) * 1.5),
      slow: s.speech > len * 0.4 ? 0.15 * clamp((115 - wpm) / 50) : 0,
    }
    const drag = clamp(Object.values(part).reduce((x, v) => x + v, 0))
    return { a: s.a, b: s.b, drag, part, silenceMs: len * silence, gap: s.gap, fillers: s.fillers }
  })
  const avg = windows.reduce((x, w) => x + w.drag * (w.b - w.a), 0) / dur
  const score = Math.round(100 * clamp(1 - avg * 1.6))

  // slow spots: runs of slow windows, worst first, each with its two biggest reasons
  const spots: (SlowSpot & { weight: number })[] = []
  for (let i = 0; i < windows.length; i++) {
    if (windows[i].drag < 0.38) continue
    let j = i
    while (j + 1 < windows.length && windows[j + 1].drag >= 0.3) j++
    const run = windows.slice(i, j + 1)
    const sum = (k: keyof (typeof run)[0]['part']) => run.reduce((x, w) => x + w.part[k], 0)
    const say: Record<string, string> = {
      silence: `${(run.reduce((x, w) => x + w.silenceMs, 0) / 1000).toFixed(1)} s without speech`,
      pause: `a ${(Math.max(...run.map(w => w.gap)) / 1000).toFixed(1)} s pause`,
      fillers: `${run.reduce((x, w) => x + w.fillers, 0)} filler words`,
      retake: 'a false start or pre-roll chatter',
      slow: 'slow delivery',
    }
    const reasons = (['silence', 'pause', 'fillers', 'retake', 'slow'] as const)
      .map(k => [k, sum(k)] as const)
      .filter(([, v]) => v > 0.06)
      .sort((x, y) => y[1] - x[1])
      .slice(0, 2)
      .map(([k]) => say[k])
    const drag = run.reduce((x, w) => x + w.drag, 0) / run.length
    if (run[run.length - 1].b - run[0].a < 1500) {
      i = j
      continue
    } // a sliver at the very end isn't worth a spot
    spots.push({ a: run[0].a, b: run[run.length - 1].b, drag, reasons, weight: drag * run.length })
    i = j
  }
  spots.sort((x, y) => y.weight - x.weight)
  return {
    windows: windows.map(({ a, b, drag }) => ({ a, b, drag })),
    score,
    spots: spots
      .slice(0, 5)
      .map(({ weight: _w, ...s }) => s)
      .sort((x, y) => x.a - y.a),
  }
}
