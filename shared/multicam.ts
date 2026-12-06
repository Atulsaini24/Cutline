/* Multi-cam: extra camera angles of the same recording. Each angle is lined up with the main recording by its
   sound (the server finds the offset), so one source time means the same moment on every camera. The edit keeps
   cutting in source time as before; which camera is on screen is a separate list of switches, so cuts, moves and
   speed changes never disturb the angle choice. The main recording's sound is always used. */
import type { MediaIndex } from './types'

/** offset: the source time (ms) at which the angle's file starts; it covers [offset, offset + dur) */
export interface Angle {
  id: string
  name: string
  offset: number
  dur: number
  /** how sure the sound match was, 0..1 */ conf: number
}
/** from source time `at`, show camera `cam` ('main' is the original recording) */
export interface CamCut {
  at: number
  cam: string
}
export interface Cams {
  angles: Angle[]
  cuts: CamCut[]
}
export const MAIN = 'main'

export const covers = (a: Angle, t: number) => t >= a.offset && t < a.offset + a.dur
/** The camera on screen at a source moment: the last switch at or before it, if that angle has footage there. */
export function camAt(cams: Cams | undefined, t: number): Angle | null {
  if (!cams?.angles.length) return null
  let id = MAIN
  for (const c of cams.cuts) {
    if (c.at <= t) id = c.cam
    else break
  }
  const a = cams.angles.find(x => x.id === id)
  return a && covers(a, t) ? a : null
}
/** Source times where the picture changes camera (switches, and where an angle's footage starts or ends). */
export function camBreaks(cams: Cams | undefined): number[] {
  if (!cams?.angles.length) return []
  const out = new Set<number>()
  for (const c of cams.cuts) out.add(c.at)
  for (const a of cams.angles) {
    out.add(a.offset)
    out.add(a.offset + a.dur)
  }
  return [...out].filter(t => t > 0).sort((a, b) => a - b)
}
export const sortCuts = (cuts: CamCut[]) => {
  const by = new Map<number, string>()
  for (const c of cuts) by.set(Math.round(c.at), c.cam)
  const out = [...by].map(([at, cam]) => ({ at, cam })).sort((a, b) => a.at - b.at)
  // drop switches to the camera already on screen
  return out.filter((c, i) => c.cam !== (i ? out[i - 1].cam : MAIN))
}

/** Switch cameras automatically, the way a live director would: cut to the camera assigned to whoever starts
 *  speaking, hold each shot at least `minShot`, and when one camera has run long, cut away (to the main/wide
 *  shot, or another angle) at the next sentence so a monologue doesn't sit on one picture.
 *  map: speaker id to camera id; speakers without one get cameras in turn. */
export function autoCams(
  ix: MediaIndex,
  cams: Cams,
  opts: { map?: Record<string, string>; minShot?: number; maxShot?: number } = {},
): CamCut[] {
  const ids = [MAIN, ...cams.angles.map(a => a.id)]
  if (ids.length < 2) return []
  const minShot = opts.minShot ?? 2500,
    maxShot = opts.maxShot ?? 14000
  const map: Record<string, string> = { ...(opts.map ?? {}) }
  // speakers without a camera: the first gets the first angle (a close-up), the next the second, and so on
  const free = cams.angles.map(a => a.id)
  let k = 0
  for (const sp of ix.speakers)
    if (!map[sp.id] || !ids.includes(map[sp.id]))
      map[sp.id] = ix.speakers.length > 1 ? (free[k++ % free.length] ?? MAIN) : MAIN
  const ok = (id: string, t: number) =>
    id === MAIN || cams.angles.some(a => a.id === id && covers(a, t) && covers(a, t + minShot))
  const cuts: CamCut[] = []
  let cur = MAIN,
    since = 0
  const go = (t: number, id: string) => {
    if (id === cur || !ok(id, t)) return false
    if (t - since < minShot && cuts.length) return false
    cuts.push({ at: Math.round(t), cam: id })
    cur = id
    since = t
    return true
  }
  for (const s of ix.sentences) {
    const want = map[s.spk] ?? MAIN
    if (want !== cur) {
      if (go(Math.max(0, s.s - 120), want)) continue
    }
    // held too long: cut away for variety, then come back with the next sentence
    if (s.s - since > maxShot) {
      const away = cur === MAIN ? (ids.find(x => x !== MAIN && ok(x, s.s)) ?? MAIN) : MAIN
      go(Math.max(0, s.s - 120), away)
    }
  }
  return sortCuts(cuts)
}

/** Line two loudness envelopes up (both 100 values a second). Returns where `ang` starts in `main` (ms) and a
 *  confidence. A coarse search over the whole recording at 10 per second, then a fine one around the best match. */
export function alignEnvelopes(main: Float32Array, ang: Float32Array): { offset: number; conf: number } {
  const coarse = (x: Float32Array) => {
    const n = Math.floor(x.length / 10)
    const out = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      let s = 0
      for (let j = 0; j < 10; j++) s += x[i * 10 + j]
      out[i] = s / 10
    }
    return z(out)
  }
  const M = coarse(main),
    A0 = coarse(ang)
  const A = A0.subarray(0, Math.min(A0.length, 3000)) // the first five minutes of the angle is plenty to recognise
  const bestL = coarseBest(M, A)
  // fine: 10 ms steps within ±150 ms of the coarse match
  const Mf = z(main),
    Af = z(ang.subarray(0, Math.min(ang.length, 6000)))
  let fbest = -Infinity,
    fL = bestL * 10
  for (let L = bestL * 10 - 15; L <= bestL * 10 + 15; L++) {
    const i0 = Math.max(0, -L),
      i1 = Math.min(Af.length, Mf.length - L)
    const n = i1 - i0
    if (n < 100) continue
    let s = 0
    for (let i = i0; i < i1; i++) s += Af[i] * Mf[i + L]
    if (s / n > fbest) {
      fbest = s / n
      fL = L
    }
  }
  // confidence: how strongly the sounds move together at that offset (Pearson r), checked by lining up the two
  // halves of the angle on their own: a real match puts both in the same place, a chance match almost never does
  const r = pearson(Af, Mf, fL)
  const rc = Math.max(0, Math.min(1, (r - 0.25) / 0.5))
  let conf = rc * 0.6 // too short to check by halves: trust the correlation only partly
  if (A.length >= 200) {
    const h = Math.floor(A.length / 2)
    const L1 = coarseBest(M, A.subarray(0, h)),
      L2 = coarseBest(M, A.subarray(h)) - h
    conf = Math.abs(L1 - bestL) <= 1 && Math.abs(L2 - bestL) <= 1 ? rc : Math.min(0.2, rc * 0.3)
  }
  return { offset: fL * 10, conf: Math.round(conf * 100) / 100 }
}
/** No usable sound: (nearly) all of it below a whisper, or the level never moves. Lining up by sound means nothing then. */
export function silent(env: Float32Array) {
  if (env.length < 50) return true
  let loud = 0,
    m = 0
  for (const v of env) {
    m += v
    if (v > -2.6) loud++
  }
  m /= env.length
  let sd = 0
  for (const v of env) sd += (v - m) ** 2
  sd = Math.sqrt(sd / env.length)
  return loud < env.length * 0.02 || sd < 0.05
}
/** the lag (in samples) at which A best matches M, by mean product over the overlap */
function coarseBest(M: Float32Array, A: Float32Array) {
  const minOverlap = Math.min(A.length, 100) * 0.6
  let best = -Infinity,
    bestL = 0
  for (let L = -A.length + 1; L < M.length; L++) {
    const i0 = Math.max(0, -L),
      i1 = Math.min(A.length, M.length - L)
    const n = i1 - i0
    if (n < minOverlap) continue
    let s = 0
    for (let i = i0; i < i1; i++) s += A[i] * M[i + L]
    const v = s / n
    if (v > best) {
      best = v
      bestL = L
    }
  }
  return bestL
}
function pearson(a: Float32Array, b: Float32Array, L: number) {
  const i0 = Math.max(0, -L),
    i1 = Math.min(a.length, b.length - L)
  const n = i1 - i0
  if (n < 50) return 0
  let ma = 0,
    mb = 0
  for (let i = i0; i < i1; i++) {
    ma += a[i]
    mb += b[i + L]
  }
  ma /= n
  mb /= n
  let sab = 0,
    saa = 0,
    sbb = 0
  for (let i = i0; i < i1; i++) {
    const x = a[i] - ma,
      y = b[i + L] - mb
    sab += x * y
    saa += x * x
    sbb += y * y
  }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0
}
function z(x: Float32Array) {
  let m = 0
  for (const v of x) m += v
  m /= x.length || 1
  let sd = 0
  for (const v of x) sd += (v - m) ** 2
  sd = Math.sqrt(sd / (x.length || 1)) || 1
  const out = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) out[i] = (x[i] - m) / sd
  return out
}
