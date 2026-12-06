/* The AI checks its own edit. After a plan is applied (or when asked "check my edit"), the result is read
   back and anything that would look or sound like a mistake is listed, each with a one-click fix:
   - a cut that lands in the middle of a word (you'd hear half a word);
   - a leftover clip too short to watch, or a two-word fragment of a sentence whose rest was cut;
   - a long silence that was kept;
   - a jump in loudness across a cut;
   - B-roll over the opening seconds, or over a frame that shows something the viewer needs to see;
   - captions colliding with a lower third.
   These are deterministic checks on the timeline and the media index, so they are instant and exact. */
import type { MediaIndex, Range } from './types'
import type { NewOp, TimelineState } from './timeline'
import { resolveLook } from './fx'
import { srcToTl } from './timeline'

export interface Issue {
  id: string
  kind: 'midword' | 'sliver' | 'fragment' | 'silence' | 'loudness' | 'broll' | 'overlap'
  at: number
  title: string
  detail: string
  fix?: { label: string; ops: NewOp[] }
}

const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
const op = (o: any): NewOp => ({ author: 'agent', runId: null, ...o })
const IMPORTANT =
  /\b(screen|monitor|slide|chart|graph|diagram|code|text|caption|sign|label|logo|product|holds?|holding|shows?|showing|demonstrat\w*|whiteboard|document)\b/i

export function reviewEdit(ix: MediaIndex, st: TimelineState): Issue[] {
  const out: Issue[] = []
  const v1 = st.v1
  if (!v1.length) return out
  const words = ix.source === 'segments' ? [] : ix.words
  const tlAt = (src: number) => srcToTl(v1, src)

  // 1. cuts in the middle of a word
  for (const [k, iv] of v1.entries()) {
    const edges: [number, 'start' | 'end'][] = []
    if (k > 0 || iv.s > 0) edges.push([iv.s, 'start'])
    if (k < v1.length - 1 || iv.e < ix.duration) edges.push([iv.e, 'end'])
    for (const [b, side] of edges) {
      const w = words.find(x => x.s + 40 < b && b < x.e - 40)
      if (!w) continue
      const r: Range = side === 'start' ? { s: b, e: Math.min(w.e, iv.e) } : { s: Math.max(w.s, iv.s), e: b }
      if (r.e - r.s < 30) continue
      out.push({
        id: `mw${b}`,
        kind: 'midword',
        at: b,
        title: `Half a word at ${fmt(tlAt(b))}`,
        detail: `The cut lands inside “${w.text}”, so a clipped sound is left.`,
        fix: {
          label: 'Trim it to the word edge',
          ops: [op({ type: 'cut', label: `Review: clean cut at “${w.text}”`, p: r })],
        },
      })
    }
  }

  // 2. clips too short to watch, and two-word fragments left from a cut sentence
  for (const [k, iv] of v1.entries()) {
    const len = iv.e - iv.s
    if (v1.length > 1 && len < 450) {
      out.push({
        id: `sl${iv.s}`,
        kind: 'sliver',
        at: iv.s,
        title: `A ${(len / 1000).toFixed(2)} s flash at ${fmt(tlAt(iv.s))}`,
        detail: 'A clip this short reads as a glitch between two cuts.',
        fix: {
          label: 'Remove it',
          ops: [op({ type: 'cut', label: 'Review: removed a flash frame', p: { s: iv.s, e: iv.e } })],
        },
      })
      continue
    }
    const inside = words.filter(w => w.s >= iv.s - 20 && w.e <= iv.e + 20 && !w.filler)
    if (inside.length && inside.length <= 2 && k > 0) {
      const sent = ix.sentences[inside[0].sent]
      const keptOfSent = sent.w.filter(w => w.s >= iv.s - 20 && w.e <= iv.e + 20).length
      if (sent.w.length >= 5 && keptOfSent <= 2 && inside.every(w => w.sent === sent.i)) {
        const r = { s: Math.max(iv.s, inside[0].s - 60), e: Math.min(iv.e, inside[inside.length - 1].e + 60) }
        out.push({
          id: `fr${iv.s}`,
          kind: 'fragment',
          at: iv.s,
          title: `Leftover “${inside.map(w => w.text).join(' ')}” at ${fmt(tlAt(iv.s))}`,
          detail: 'The rest of that sentence was cut, so these words hang on their own.',
          fix: {
            label: 'Cut the fragment',
            ops: [op({ type: 'cut', label: 'Review: removed a leftover fragment', p: r })],
          },
        })
      }
    }
  }

  // 3. long silences still in the edit
  for (let i = 1; i < words.length; i++) {
    const a = words[i - 1].e,
      b = words[i].s
    if (b - a < 2500) continue
    const iv = v1.find(x => x.s <= a && x.e >= b)
    if (!iv) continue
    const r = { s: a + 300, e: b - 300 }
    out.push({
      id: `si${a}`,
      kind: 'silence',
      at: a,
      title: `${((b - a) / 1000).toFixed(1)} s of silence at ${fmt(tlAt(a))}`,
      detail: 'Viewers tend to leave during long dead air.',
      fix: {
        label: 'Shorten to 0.6 s',
        ops: [op({ type: 'cut', label: 'Review: shortened a long silence', p: r })],
      },
    })
  }

  // 4. loudness jumps across a cut (peaks are 50 ms buckets)
  const pk = ix.peaks ?? []
  if (pk.length && !st.audio?.studio) {
    const level = (a: number, b: number) => {
      const xs = pk.slice(Math.max(0, Math.floor(a / 50)), Math.ceil(b / 50))
      return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0
    }
    let worst: { at: number; db: number } | null = null
    for (let k = 1; k < v1.length; k++) {
      const before = level(v1[k - 1].e - 1200, v1[k - 1].e),
        after = level(v1[k].s, v1[k].s + 1200)
      if (before < 0.06 || after < 0.06) continue
      const db = Math.abs(20 * Math.log10(after / before))
      if (db >= 8 && (!worst || db > worst.db)) worst = { at: v1[k].s, db }
    }
    if (worst)
      out.push({
        id: `ld${worst.at}`,
        kind: 'loudness',
        at: worst.at,
        title: `Volume jumps ${Math.round(worst.db)} dB at ${fmt(tlAt(worst.at))}`,
        detail: 'The two sides of this cut were recorded at different levels.',
        fix: {
          label: 'Turn on Studio sound (evens levels)',
          ops: [
            op({
              type: 'setAudio',
              label: 'Review: Studio sound on to even the levels',
              p: { studio: true },
            }),
          ],
        },
      })
  }

  // 5. B-roll over the opening, or over something the viewer needs to see
  for (const b of st.broll ?? []) {
    const a = tlAt(b.anchor)
    const seen = (ix.frames ?? []).filter(
      f => f.t >= b.anchor - 1000 && f.t <= b.anchor + b.dur && IMPORTANT.test(f.text),
    )
    const why =
      a < 3000
        ? 'It covers the first seconds, where the hook needs the speaker on camera.'
        : seen.length
          ? `It hides something on screen: ${seen[0].text.replace(/\.$/, '').toLowerCase()}.`
          : null
    if (!why) continue
    const later = a < 3000 ? Math.min(ix.duration - b.dur, b.anchor + 3000 - a + 500) : null
    out.push({
      id: `br${b.id}`,
      kind: 'broll',
      at: b.anchor,
      title: `B-roll in the way at ${fmt(a)}`,
      detail: why,
      fix:
        later != null
          ? {
              label: 'Move it after the opening',
              ops: [
                op({
                  type: 'moveBroll',
                  label: 'Review: moved B-roll off the opening',
                  p: { id: b.id, anchor: Math.round(later) },
                }),
              ],
            }
          : {
              label: 'Remove this B-roll',
              ops: [
                op({
                  type: 'removeBroll',
                  label: 'Review: removed B-roll covering the screen',
                  p: { id: b.id },
                }),
              ],
            },
    })
  }

  // 6. captions colliding with a lower third
  if (st.cap.on && (st.texts ?? []).some(t => t.kind === 'lower')) {
    const look = resolveLook(st.cap.style, st.cap.look)
    if (look.pos === 'bottom') {
      const t = st.texts.find(x => x.kind === 'lower')!
      out.push({
        id: 'ov-lower',
        kind: 'overlap',
        at: t.at,
        title: `Captions sit on the lower third at ${fmt(tlAt(t.at))}`,
        detail: 'Both use the bottom of the frame, so they overlap while the name is up.',
        fix: {
          label: 'Move captions to the top',
          ops: [op({ type: 'captionLook', label: 'Review: captions moved to the top', p: { pos: 'top' } })],
        },
      })
    }
  }
  return out.sort((a, b) => a.at - b.at)
}
