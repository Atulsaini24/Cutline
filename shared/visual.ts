/* Search what's on screen: frame descriptions (made by the backend's vision pass) matched against a query.
   Shared so the editor can search instantly, the offline demo included, and the edit agent can use the same hits. */
export interface FrameNote {
  t: number
  text: string
}

const STOP = new Set(
  'a an the of in on at to is are was were be with and or for from that this every all any where when show find me shot shots scene scenes frame frames part parts moment moments clip clips video visible screen someone person people there their they it its whenever each times time'.split(
    ' ',
  ),
)
const stem = (w: string) => (w.length > 4 ? w.replace(/(ing|ed)$/, '').replace(/([^s])s$/, '$1') : w)
export const words = (q: string) =>
  q
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1 && !STOP.has(w))
    .map(stem)

/** Rank frames against a query by word overlap (good enough for "laptop", "looking away", "slide with a chart").
 *  Neighbouring hits merge into one stretch so results read as moments, not single frames. */
export function searchFrames(frames: FrameNote[], q: string, step: number) {
  const want = words(q)
  if (!want.length) return []
  const hits = frames
    .map(f => {
      const have = new Set(words(f.text))
      const n = want.filter(w => have.has(w)).length
      return { ...f, score: n / want.length }
    })
    .filter(h => h.score >= (want.length > 2 ? 0.5 : 1))
  const out: { a: number; b: number; text: string; score: number; t: number }[] = []
  for (const h of hits) {
    const last = out[out.length - 1]
    // the very next frame extends the same moment
    if (last && h.t <= last.b) {
      last.b = h.t + step
      last.score = Math.max(last.score, h.score)
    } else out.push({ a: h.t, b: h.t + step, text: h.text, score: h.score, t: h.t })
  }
  return out
}
