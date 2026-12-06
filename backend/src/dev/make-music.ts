// Composes Cutline's built-in background music: original, royalty-free loops made by a tiny
// synthesizer, so every project can have a music bed without licences or an API.
//   lofi    - warm electric-piano chords, round bass, soft brushed drums and vinyl crackle, 80 bpm
//   ambient - slow, airy pads with a gentle pulse, for calm or serious talk
// Each loop wraps its own tails around, so it repeats without a seam.
// Run: npx tsx src/dev/make-music.ts   (writes frontend/public/media/music-*.m4a)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import ffmpegPath from 'ffmpeg-static'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const SR = 44100
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)
let seed = 7
const rnd = () => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}

class Mix {
  L: Float32Array
  R: Float32Array
  constructor(public secs: number) {
    this.L = new Float32Array(Math.round(secs * SR))
    this.R = new Float32Array(Math.round(secs * SR))
  }
  get n() {
    return this.L.length
  }
  /** Add a sound starting at t seconds; it wraps past the end so the loop is seamless. */
  add(t: number, len: number, pan: number, f: (s: number) => number) {
    const start = Math.round(t * SR),
      N = Math.round(len * SR),
      gl = Math.cos(((pan + 1) * Math.PI) / 4),
      gr = Math.sin(((pan + 1) * Math.PI) / 4)
    for (let i = 0; i < N; i++) {
      const v = f(i / SR)
      const k = (start + i) % this.n
      this.L[k] += v * gl
      this.R[k] += v * gr
    }
  }
  /** A stereo feedback delay with wrap-around, a cheap room. */
  room(ms: number, fb: number, wet: number) {
    const d = Math.round((ms / 1000) * SR)
    for (const [A, B] of [
      [this.L, this.R],
      [this.R, this.L],
    ] as const) {
      const out = new Float32Array(this.n)
      for (let pass = 0; pass < 2; pass++)
        for (let i = 0; i < this.n; i++)
          out[i] = B[(i - d + this.n) % this.n] * wet + out[(i - d + this.n) % this.n] * fb
      for (let i = 0; i < this.n; i++) A[i] += out[i]
    }
  }
  wav(file: string) {
    let peak = 0
    for (let i = 0; i < this.n; i++) peak = Math.max(peak, Math.abs(this.L[i]), Math.abs(this.R[i]))
    const g = 0.89 / (peak || 1)
    const b = Buffer.alloc(44 + this.n * 4)
    b.write('RIFF', 0)
    b.writeUInt32LE(36 + this.n * 4, 4)
    b.write('WAVE', 8)
    b.write('fmt ', 12)
    b.writeUInt32LE(16, 16)
    b.writeUInt16LE(1, 20)
    b.writeUInt16LE(2, 22)
    b.writeUInt32LE(SR, 24)
    b.writeUInt32LE(SR * 4, 28)
    b.writeUInt16LE(4, 32)
    b.writeUInt16LE(16, 34)
    b.write('data', 36)
    b.writeUInt32LE(this.n * 4, 40)
    for (let i = 0; i < this.n; i++) {
      b.writeInt16LE(Math.round(Math.tanh(this.L[i] * g) * 32767), 44 + i * 4)
      b.writeInt16LE(Math.round(Math.tanh(this.R[i] * g) * 32767), 46 + i * 4)
    }
    fs.writeFileSync(file, b)
  }
}

function lofi() {
  const bpm = 80,
    beat = 60 / bpm,
    bar = beat * 4
  // Fmaj9 - Em7 - Dm9 - Cmaj7(add9), two bars each
  const chords = [
    [53, 57, 60, 64, 67],
    [52, 55, 59, 62, 66],
    [50, 53, 57, 60, 64],
    [48, 52, 55, 59, 62],
  ]
  const roots = [41, 40, 38, 36]
  const m = new Mix(bar * 8)
  const ep = (f: number) => (s: number) => {
    const env = Math.min(1, s / 0.008) * Math.exp(-s * 0.9)
    const trem = 1 + 0.12 * Math.sin(2 * Math.PI * 4.2 * s)
    return (
      0.16 *
      env *
      trem *
      (Math.sin(2 * Math.PI * f * s) +
        0.32 * Math.sin(2 * Math.PI * 2 * f * s) * Math.exp(-s * 4) +
        0.12 * Math.sin(2 * Math.PI * 3.01 * f * s) * Math.exp(-s * 7))
    )
  }
  for (let b = 0; b < 8; b++) {
    const c = chords[Math.floor(b / 2)],
      t0 = b * bar
    // a lazy strum on beat 1, a lighter one on the "and" of 2
    c.forEach((n, k) => m.add(t0 + k * 0.022 + rnd() * 0.01, 2.6, k % 2 ? 0.35 : -0.35, ep(hz(n))))
    c.slice(1).forEach((n, k) =>
      m.add(t0 + beat * 1.5 + 0.04 + k * 0.018, 1.4, k % 2 ? -0.3 : 0.3, s => 0.55 * ep(hz(n))(s)),
    )
    // round bass on 1 and 3
    const r = hz(roots[Math.floor(b / 2)])
    for (const at of [0, 2.5])
      m.add(
        t0 + at * beat,
        beat * 1.4,
        0,
        s =>
          0.42 *
          Math.min(1, s / 0.01) *
          Math.exp(-s * 1.6) *
          (Math.sin(2 * Math.PI * r * s) + 0.2 * Math.sin(2 * Math.PI * 2 * r * s)),
      )
    for (let q = 0; q < 4; q++) {
      const t = t0 + q * beat
      if (q === 0 || q === 2)
        m.add(t, 0.35, 0, s => {
          const f = 45 + 75 * Math.exp(-s * 30)
          return 0.55 * Math.exp(-s * 9) * Math.sin(2 * Math.PI * f * s)
        })
      if (q === 1 || q === 3) {
        let lp = 0
        m.add(t + 0.01, 0.25, 0.1, s => {
          lp += 0.25 * (rnd() * 2 - 1 - lp)
          return 0.2 * Math.exp(-s * 20) * lp + 0.08 * Math.exp(-s * 30) * Math.sin(2 * Math.PI * 190 * s)
        })
      }
      // swung hats
      for (const h of [0, 0.58]) {
        let hp = 0,
          prev = 0
        m.add(t + h * beat, 0.08, -0.45, s => {
          const x = rnd() * 2 - 1
          hp = 0.85 * (hp + x - prev)
          prev = x
          return (h ? 0.045 : 0.06) * Math.exp(-s * 70) * hp
        })
      }
    }
  }
  // vinyl: a soft bed of noise and sparse crackles
  for (let i = 0; i < m.n; i++) {
    const c = rnd() < 0.0004 ? (rnd() - 0.5) * 0.25 : 0
    const v = (rnd() - 0.5) * 0.006 + c
    m.L[i] += v
    m.R[i] += v * 0.9
  }
  m.room(190, 0.25, 0.18)
  return m
}

function ambient() {
  const bar = 4 // seconds
  // Am9 - Fmaj7 - Cmaj7 - G6, slow swells
  const chords = [
    [57, 60, 64, 67, 71],
    [53, 57, 60, 64, 69],
    [48, 55, 59, 64, 67],
    [55, 59, 62, 64, 71],
  ]
  const m = new Mix(bar * 8)
  const pad = (f: number, len: number) => (s: number) => {
    const env = Math.min(1, s / 1.6) * Math.min(1, (len - s) / 1.4)
    let v = 0
    for (const d of [-0.004, 0, 0.0035]) v += Math.sin(2 * Math.PI * f * (1 + d) * s + d * 300)
    return 0.07 * env * (v + 0.25 * Math.sin(2 * Math.PI * 2 * f * s))
  }
  for (let b = 0; b < 8; b++) {
    const c = chords[Math.floor(b / 2) % 4]
    const t0 = b * bar
    if (b % 2 === 0)
      c.forEach((n, k) =>
        m.add(t0 + k * 0.08, bar * 2 + 1.8, (k / (c.length - 1)) * 1.2 - 0.6, pad(hz(n), bar * 2 + 1.8)),
      )
    // a soft pulse of the root an octave down, and a high glint
    const r = hz(c[0] - 12)
    for (let q = 0; q < 8; q++)
      m.add(t0 + (q * bar) / 8, 0.5, 0, s => 0.07 * Math.exp(-s * 5) * Math.sin(2 * Math.PI * r * s))
    m.add(
      t0 + bar * 0.75,
      2.5,
      b % 2 ? 0.5 : -0.5,
      s => 0.03 * Math.exp(-s * 1.4) * Math.sin(2 * Math.PI * hz(c[4] + 12) * s),
    )
  }
  m.room(320, 0.42, 0.3)
  return m
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-music-'))
for (const [name, make] of [
  ['lofi', lofi],
  ['ambient', ambient],
] as const) {
  const w = path.join(tmp, `${name}.wav`)
  make().wav(w)
  const out = path.join(ROOT, `frontend/public/media/music-${name}.m4a`)
  execFileSync(ffmpegPath as unknown as string, [
    '-y',
    '-v',
    'error',
    '-i',
    w,
    '-af',
    'lowpass=f=9000,loudnorm=I=-18:TP=-2:LRA=7',
    '-ar',
    '44100',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    out,
  ])
  console.log(`wrote ${path.relative(ROOT, out)} (${(fs.statSync(out).size / 1024).toFixed(0)} KB)`)
}
