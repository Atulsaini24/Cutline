/* Rearranging an edit from a plan: a new clip order and speed changes, described in source time so they still
   make sense after the plan's cuts land. arrangeOps turns them into ordinary edits (split, setSpeed, moveClip),
   each checked against the timeline as it will be when it lands; anything that no longer fits is skipped. */
import type { Range } from './types'
import { applyOp, clipDur, validateOp, type NewOp, type TimelineState } from './timeline'

export interface ArrangeReq {
  /** clips in the order they should play, each as the source range of a clip at planning time */
  order?: Range[]
  /** stretches to play faster or slower (0.5 to 2) */
  speeds?: (Range & { speed: number })[]
}
const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

export function arrangeOps(st0: TimelineState, req: ArrangeReq, runId: string | null): NewOp[] {
  const st: TimelineState = JSON.parse(JSON.stringify(st0))
  const ops: NewOp[] = []
  let n = 0
  const push = (o: any) => {
    const op = { author: 'agent', runId, ...o } as NewOp
    if (validateOp(st, op)) return false
    applyOp(st, { ...op, id: `arr${n++}`, version: 0, at: 0 } as any)
    ops.push(op)
    return true
  }
  for (const r of req.speeds ?? []) {
    const sp = Math.max(0.5, Math.min(2, Math.round(r.speed * 100) / 100))
    // a stretch inside a clip becomes its own clip first
    for (const at of [r.s, r.e])
      if (st.v1.some(iv => iv.s < at - 80 && at + 80 < iv.e))
        push({ type: 'split', label: `Split at ${fmt(at)} for a speed change`, p: { at: Math.round(at) } })
    for (const iv of [...st.v1])
      if (iv.s >= r.s - 80 && iv.e <= r.e + 80 && (iv.speed ?? 1) !== sp)
        push({ type: 'setSpeed', label: `${sp}× speed at ${fmt(iv.s)}`, p: { s: iv.s, e: iv.e, speed: sp } })
  }
  if (req.order?.length) {
    // each clip now takes the place of the planned clip its start falls in; clips the plan didn't mention keep their order, after
    const rank = (iv: Range) => {
      const k = req.order!.findIndex(o => iv.s >= o.s - 1 && iv.s < o.e)
      return k < 0 ? Infinity : k
    }
    const target = st.v1
      .map((iv, i) => ({ iv, r: rank(iv), i }))
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .map(x => x.iv)
    for (let j = 0; j < target.length; j++) {
      const want = target[j],
        cur = st.v1[j]
      if (!cur || (cur.s === want.s && cur.e === want.e)) continue
      push({
        type: 'moveClip',
        label: `Moved the clip from ${fmt(want.s)} to position ${j + 1}`,
        p: { s: want.s, e: want.e, before: cur.s },
      })
    }
  }
  return ops
}

/** The clips as the AI sees them: numbered in play order, with where they come from and how they start. */
export function clipsForModel(st: TimelineState, firstWords: (r: Range) => string, max = 60) {
  if (st.v1.length < 2 && !(st.v1[0]?.speed && st.v1[0].speed !== 1)) return ''
  const lines = st.v1
    .slice(0, max)
    .map(
      (iv, k) =>
        `C${k + 1} [${fmt(iv.s)}–${fmt(iv.e)} of the recording, ${(clipDur(iv) / 1000).toFixed(1)} s${iv.speed && iv.speed !== 1 ? `, ${iv.speed}×` : ''}]: "${firstWords(iv)}"`,
    )
  return `Clips on the timeline, in play order:\n${lines.join('\n')}${st.v1.length > max ? `\n… ${st.v1.length - max} more clips` : ''}`
}
