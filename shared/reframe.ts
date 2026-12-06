/* Auto-reframe: Shorts crop a 9:16 window out of a 16:9 recording. Instead of always taking the middle,
   follow where the action is. The backend samples small grey frames twice a second; motionFocus turns them
   into a smooth horizontal track, and focusFor picks one steady crop position per clip (no jittery panning). */
export const FOCUS_STEP = 500

/** frames: grey pixels (w*h each, row by row). Returns the horizontal centre of motion per frame, 0..1, smoothed. */
export function motionFocus(frames: Uint8Array[], w: number, h: number): number[] {
  const out: number[] = []
  let cur = 0.5
  for (let f = 0; f < frames.length; f++) {
    const a = frames[f],
      b = frames[f - 1]
    if (b) {
      const col = new Float64Array(w)
      let total = 0
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const d = Math.abs(a[y * w + x] - b[y * w + x])
          if (d > 12) {
            col[x] += d
            total += d
          }
        }
      // enough motion to trust: the weighted centre of the moving columns (squared, so one busy spot wins over noise)
      if (total > w * h * 0.6) {
        let sw = 0,
          sx = 0
        for (let x = 0; x < w; x++) {
          const e = col[x] * col[x]
          sw += e
          sx += (e * (x + 0.5)) / w
        }
        if (sw > 0) cur = cur * 0.6 + (sx / sw) * 0.4
      }
    }
    out.push(+cur.toFixed(3))
  }
  return out
}

/** One crop centre for a stretch of source time: the median of the track, so a short flicker doesn't move it. */
export function focusFor(focus: number[] | undefined, a: number, b: number): number {
  if (!focus?.length) return 0.5
  const i0 = Math.max(0, Math.floor(a / FOCUS_STEP)),
    i1 = Math.min(focus.length - 1, Math.max(i0, Math.ceil(b / FOCUS_STEP)))
  const v = focus.slice(i0, i1 + 1).sort((x, y) => x - y)
  if (!v.length) return 0.5
  const m = v[v.length >> 1]
  // a person near the middle stays centred; only move when the action is clearly to one side
  return Math.abs(m - 0.5) < 0.06 ? 0.5 : m
}
