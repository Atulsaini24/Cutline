/* Match a reference style. A reference video (one the creator made or has the rights to) is measured, and only
   the measurements are kept; nothing from it is copied into the edit. The measurements become ordinary edits:
   - pacing: pauses no longer than the reference's typical pause, so the edit breathes at the same rate;
   - cut rhythm: hard jump cuts for a fast-cut reference, a soft dissolve for a slow one;
   - captions: on or off, and the closest caption style (position, all caps, word highlighting);
   - colour: the closest colour look;
   - sound: Studio sound when the reference is mastered loud.
   Every edit is one AI run, so the whole match can be undone in one step or picked apart. */
import type { MediaIndex } from './types'
import type { NewOp, TimelineState } from './timeline'
import { keptIn, seqDur, srcToTl } from './timeline'
import { resolveLook, type LookId } from './fx'

export interface StyleProfile {
  name: string
  duration: number
  /** shot changes per minute, and the median shot length (ms) */
  cutsPerMin: number
  medianShot: number
  /** pauses in speech: the share of time silent, and the 90th-percentile pause (ms) */
  silentShare: number
  pauseP90: number
  /** integrated loudness, LUFS */
  lufs: number | null
  /** from looking at a few frames (needs a Gemini key); null when not looked at */
  seen: {
    captions: boolean
    capPos: 'top' | 'middle' | 'bottom' | null
    capUpper: boolean
    capHighlight: boolean
    look: LookId | 'natural'
    notes: string
  } | null
}

export interface EditStats {
  cutsPerMin: number
  medianShot: number
  pauseP90: number
  silentShare: number
}

const pct = (xs: number[], q: number) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))]
}

/** The same measurements, taken on the creator's edit as it stands. */
export function measureEdit(ix: MediaIndex, st: TimelineState): EditStats {
  const v1 = st.v1
  const dur = seqDur(v1) || 1
  // picture changes on the timeline: clip seams, shot changes inside kept footage, B-roll in and out
  const marks = new Set<number>()
  let acc = 0
  for (const iv of v1) {
    if (acc > 0) marks.add(Math.round(acc))
    acc += (iv.e - iv.s) / (iv.speed ?? 1)
  }
  for (const sc of ix.scenes ?? []) if (keptIn(v1, sc)) marks.add(Math.round(srcToTl(v1, sc)))
  for (const b of st.broll ?? [])
    if (keptIn(v1, b.anchor)) {
      const a = srcToTl(v1, b.anchor)
      marks.add(Math.round(a))
      marks.add(Math.round(a + b.dur))
    }
  const pts = [0, ...[...marks].filter(t => t > 0 && t < dur).sort((a, b) => a - b), dur]
  const shots = pts
    .slice(1)
    .map((t, i) => t - pts[i])
    .filter(x => x > 100)
  const words = ix.source === 'segments' ? [] : ix.words.filter(w => keptIn(v1, (w.s + w.e) / 2))
  const gaps: number[] = []
  let silent = 0
  for (let i = 1; i < words.length; i++) {
    const a = srcToTl(v1, words[i - 1].e - 1),
      b = srcToTl(v1, words[i].s)
    if (b - a > 250) {
      gaps.push(b - a)
      silent += b - a
    }
  }
  return {
    cutsPerMin: Math.round(((pts.length - 2) / (dur / 60000)) * 10) / 10,
    medianShot: Math.round(pct(shots, 0.5)),
    pauseP90: Math.round(pct(gaps, 0.9)),
    silentShare: Math.round((silent / dur) * 100) / 100,
  }
}

/** The closest caption preset to what was seen on screen. */
function captionPreset(seen: NonNullable<StyleProfile['seen']>) {
  if (seen.capHighlight && seen.capUpper) return 'pop' as const
  if (seen.capHighlight) return 'karaoke' as const
  if (seen.capUpper) return 'bold' as const
  return 'clean' as const
}

export interface StyleMatch {
  ops: NewOp[]
  changes: string[]
  skipped: string[]
}

/** Turn a reference's measurements into edits on this project. runId groups them into one undoable AI run. */
export function matchStyle(p: StyleProfile, ix: MediaIndex, st: TimelineState, runId: string): StyleMatch {
  const ops: NewOp[] = []
  const changes: string[] = []
  const skipped: string[] = []
  const op = (o: any) => ops.push({ author: 'agent', runId, ...o } as NewOp)
  const mine = measureEdit(ix, st)

  // 1. pacing: shorten every kept pause longer than the reference's typical long pause
  const target = Math.max(250, Math.min(1500, p.pauseP90 || 600))
  const words = ix.source === 'segments' ? [] : ix.words
  let shortened = 0,
    saved = 0
  for (let i = 1; i < words.length; i++) {
    const a = words[i - 1].e,
      b = words[i].s
    if (b - a <= target + 150) continue
    // only a pause that is still whole in the edit (an earlier cut inside it means it was already handled)
    const kept = st.v1.reduce((x, iv) => x + Math.max(0, Math.min(b, iv.e) - Math.max(a, iv.s)), 0)
    if (kept < b - a - 1) continue
    const r = { s: Math.round(a + target / 2), e: Math.round(b - target / 2) }
    op({ type: 'cut', label: `Style match: pause shortened to ${(target / 1000).toFixed(1)} s`, p: r })
    shortened++
    saved += r.e - r.s
  }
  if (shortened)
    changes.push(
      `Shortened ${shortened} pause${shortened > 1 ? 's' : ''} to ${(target / 1000).toFixed(1)} s, like the reference (saves ${(saved / 1000).toFixed(1)} s)`,
    )
  else if (words.length)
    skipped.push(
      `Pauses already match (the reference’s long pauses are about ${(target / 1000).toFixed(1)} s)`,
    )

  // 2. cut rhythm
  if (p.cutsPerMin >= 12) {
    if (st.fx?.transAll || Object.keys(st.fx?.trans ?? {}).length) {
      op({ type: 'setTransitionAll', label: 'Style match: hard jump cuts', p: { kind: null } })
      changes.push(`Hard jump cuts: the reference changes shot ${p.cutsPerMin.toFixed(0)} times a minute`)
    } else skipped.push('Already using hard cuts, like the fast-cut reference')
  } else if (p.cutsPerMin > 0 && p.cutsPerMin <= 4 && !st.fx?.transAll && st.v1.length > 1) {
    op({ type: 'setTransitionAll', label: 'Style match: soft dissolves', p: { kind: 'dissolve' } })
    changes.push(
      `Soft dissolves between clips: the reference holds shots for about ${(p.medianShot / 1000).toFixed(0)} s`,
    )
  }
  if (p.cutsPerMin >= 12 && mine.cutsPerMin < p.cutsPerMin / 2)
    skipped.push(
      `Your edit changes picture ${mine.cutsPerMin} times a minute against the reference’s ${p.cutsPerMin}. Ask the AI to add B-roll to close the gap.`,
    )

  // 3. captions and 4. colour, from the frames
  if (p.seen) {
    if (p.seen.captions) {
      const preset = captionPreset(p.seen)
      if (!st.cap.on) op({ type: 'captionsOn', label: 'Style match: captions on', p: { on: true } })
      if (st.cap.style !== preset)
        op({ type: 'captionStyle', label: `Style match: ${preset} captions`, p: { style: preset } })
      const pos = p.seen.capPos ?? 'bottom'
      if (resolveLook(preset, st.cap.look).pos !== pos)
        op({ type: 'captionLook', label: `Style match: captions at the ${pos}`, p: { pos } })
      changes.push(
        `Captions like the reference: ${preset}${p.seen.capUpper ? ', all caps' : ''}${p.seen.capHighlight ? ', the spoken word highlighted' : ''}, at the ${pos}`,
      )
    } else if (st.cap.on)
      skipped.push(
        'The reference has no burned-in captions; yours stay on (turn them off in Captions if you like)',
      )
    if (p.seen.look !== 'natural' && st.fx?.look !== p.seen.look) {
      op({ type: 'setLook', label: `Style match: ${p.seen.look} colour`, p: { look: p.seen.look } })
      changes.push(`A ${p.seen.look} colour look, closest to the reference’s grade`)
    }
  } else skipped.push('Captions and colour weren’t compared: looking at frames needs a GEMINI_API_KEY')

  // 5. sound
  if (p.lufs != null && p.lufs > -17 && !st.audio?.studio) {
    op({ type: 'setAudio', label: 'Style match: Studio sound', p: { studio: true } })
    changes.push(`Studio sound on: the reference is mastered loud (${p.lufs.toFixed(0)} LUFS)`)
  }
  return { ops, changes, skipped }
}
