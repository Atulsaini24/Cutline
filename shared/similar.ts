/* "Do more like this": after a cut made by hand, find the same kind of moment elsewhere.
   Three kinds are recognised exactly, from the transcript and its timing:
   - a phrase ("you know", "basically", "so yeah"): every other time it is said, cut with the same padding;
   - a pause: every other pause at least as long, shortened to what the creator left;
   - a false start or pre-roll sentence: every other one the index tagged the same way.
   Anything else (a whole sentence about a topic) is offered to the AI as an example to generalise from. */
import type { MediaIndex, Range } from './types'
import { keptIn } from './timeline'

export interface Similar {
  kind: 'phrase' | 'pause' | 'tag' | 'ai'
  label: string
  ranges: Range[]
  example: string
}
const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')

export function similarTo(cut: Range, ix: MediaIndex, kept: Range[]): Similar | null {
  const W = ix.words
  if (!W.length || ix.source === 'segments') return null
  const inside = W.filter(w => w.s >= cut.s - 40 && w.e <= cut.e + 40)
  const isKept = (r: Range) => keptIn(kept, (r.s + r.e) / 2)

  // a pause: no words inside the cut
  if (!inside.length) {
    const next = W.findIndex(w => w.s >= cut.e - 40)
    if (next <= 0) return null
    const prev = W[next - 1],
      nx = W[next]
    const gap = nx.s - prev.e
    if (gap < 400) return null
    const left = Math.max(120, gap - (cut.e - cut.s))
    const over = Math.max(500, Math.min(gap, left + 300))
    const ranges: Range[] = []
    for (let k = 1; k < W.length; k++) {
      const a = W[k - 1].e,
        b = W[k].s
      if (b - a < over || (a <= cut.s && b >= cut.e)) continue
      const r = { s: Math.round(a + left / 2), e: Math.round(b - left / 2) }
      if (r.e - r.s >= 150 && isKept(r)) ranges.push(r)
    }
    return ranges.length
      ? {
          kind: 'pause',
          label: `pause${ranges.length > 1 ? 's' : ''} over ${(over / 1000).toFixed(1)} s, shortened to ${(left / 1000).toFixed(1)} s like this one`,
          ranges,
          example: `a pause shortened to ${(left / 1000).toFixed(1)} s`,
        }
      : null
  }

  // whole sentences: false starts and pre-roll are tagged by the index
  const sents = [...new Set(inside.map(w => w.sent))].map(i => ix.sentences[i])
  const whole = sents.every(s => s.w.every(w => w.s >= cut.s - 40 && w.e <= cut.e + 40))
  const tag = whole && sents.length && sents.every(s => s.tag === sents[0].tag) ? sents[0].tag : null
  if (tag) {
    const ranges = ix.sentences
      .filter(s => s.tag === tag && !sents.includes(s))
      .map(s => ({ s: s.s, e: s.e }))
      .filter(isKept)
    return ranges.length
      ? {
          kind: 'tag',
          label: tag === 'retake' ? 'false starts (earlier takes)' : 'pre-roll chatter',
          ranges,
          example: inside.map(w => w.text).join(' '),
        }
      : null
  }

  // a short phrase: find it everywhere else it is said
  if (inside.length <= 6 && sents.length === 1) {
    const want = inside.map(w => norm(w.text)).filter(Boolean)
    if (!want.length) return null
    const padA = Math.max(0, inside[0].s - cut.s),
      padB = Math.max(0, cut.e - inside[inside.length - 1].e)
    const ranges: Range[] = []
    for (let k = 0; k + want.length <= W.length; k++) {
      if (k === inside[0].i) continue
      let ok = true
      for (let j = 0; j < want.length && ok; j++) ok = norm(W[k + j].text) === want[j]
      if (!ok) continue
      const first = W[k],
        last = W[k + want.length - 1]
      // keep the padding the creator used, but never eat into the neighbouring words
      const s = Math.max(first.s - padA, W[k - 1]?.e ?? 0),
        e = Math.min(last.e + padB, W[k + want.length]?.s ?? ix.duration)
      const r = { s: Math.round(s), e: Math.round(e) }
      if (isKept(r)) ranges.push(r)
    }
    const said = inside.map(w => w.text.replace(/[.,!?]+$/, '')).join(' ')
    return ranges.length ? { kind: 'phrase', label: `more “${said}”`, ranges, example: said } : null
  }

  // anything else: let the AI generalise from the example
  return {
    kind: 'ai',
    label: 'moments like this',
    ranges: [],
    example: inside
      .map(w => w.text)
      .join(' ')
      .slice(0, 300),
  }
}
