// Gives the built-in demo episode a real voice track, so the demo plays, cuts and captions real speech.
//   1. Gemini's multi-speaker text-to-speech reads the demo script as Maya and Dev.
//   2. Whisper (Groq) times every word in the generated audio.
//   3. The script's words are aligned to those timings; the long pauses the script asks for are
//      written into the audio as real silence, so "shorten pauses" has something to find.
//   4. Writes frontend/public/media/demo-voice.m4a and shared/sample-voice.ts (word timings + peaks).
// Needs GEMINI_API_KEY and GROQ_API_KEY in backend/.env. Run: npx tsx src/dev/make-demo-voice.ts
import 'dotenv/config'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import ffmpegPath from 'ffmpeg-static'
import { SCRIPT } from '../../../shared/sample'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const RATE = 24000
const TTS_MODEL = process.env.TTS_MODEL || 'gemini-3.1-flash-tts-preview'
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-voice-'))
const norm = (t: string) =>
  t
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[^a-z0-9']/g, '')

async function tts(): Promise<Int16Array> {
  const lines = SCRIPT.map(([spk, text]) => `${spk === 'M' ? 'Maya' : 'Dev'}: ${text}`).join('\n')
  const prompt = `Read this podcast recording exactly as written, word for word, in a relaxed, natural conversational tone. Keep every "um", "uh", "like" and repeated phrase: they are part of the recording.\n\n${lines}`
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${TTS_MODEL}:generateContent?key=${process.env.GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            multiSpeakerVoiceConfig: {
              speakerVoiceConfigs: [
                { speaker: 'Maya', voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } },
                { speaker: 'Dev', voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } } },
              ],
            },
          },
        },
      }),
    },
  )
  const j: any = await res.json()
  const data = j.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data
  if (!data) throw new Error(`TTS failed (${res.status}): ${JSON.stringify(j).slice(0, 400)}`)
  const buf = Buffer.from(data, 'base64')
  return new Int16Array(buf.buffer, buf.byteOffset, buf.length / 2)
}

function wav(pcm: Int16Array, file: string) {
  const h = Buffer.alloc(44)
  const n = pcm.length * 2
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + n, 4)
  h.write('WAVE', 8)
  h.write('fmt ', 12)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20)
  h.writeUInt16LE(1, 22)
  h.writeUInt32LE(RATE, 24)
  h.writeUInt32LE(RATE * 2, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36)
  h.writeUInt32LE(n, 40)
  fs.writeFileSync(file, Buffer.concat([h, Buffer.from(pcm.buffer, pcm.byteOffset, n)]))
}

async function whisper(file: string): Promise<{ word: string; start: number; end: number }[]> {
  const form = new FormData()
  form.append('file', new Blob([fs.readFileSync(file)], { type: 'audio/wav' }), 'voice.wav')
  form.append('model', 'whisper-large-v3-turbo')
  form.append('response_format', 'verbose_json')
  form.append('timestamp_granularities[]', 'word')
  form.append('language', 'en')
  // ask Whisper to keep disfluencies instead of tidying them away
  form.append('prompt', 'Um, uh, so, like, you know. Okay, is it, is it recording?')
  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    body: form,
  })
  const j: any = await res.json()
  if (!j.words) throw new Error(`Whisper failed (${res.status}): ${JSON.stringify(j).slice(0, 300)}`)
  return j.words
}

/** Needleman-Wunsch style alignment of script tokens to Whisper words; unmatched tokens are interpolated. */
function align(script: string[], heard: { word: string; start: number; end: number }[]) {
  const A = script.map(norm),
    B = heard.map(h => norm(h.word))
  const n = A.length,
    m = B.length
  const sc = Array.from({ length: n + 1 }, () => new Float64Array(m + 1))
  for (let i = 1; i <= n; i++) sc[i][0] = -i
  for (let k = 1; k <= m; k++) sc[0][k] = -k
  for (let i = 1; i <= n; i++)
    for (let k = 1; k <= m; k++)
      sc[i][k] = Math.max(
        sc[i - 1][k - 1] + (A[i - 1] === B[k - 1] ? 2 : -1),
        sc[i - 1][k] - 1,
        sc[i][k - 1] - 1,
      )
  const match: (number | null)[] = new Array(n).fill(null)
  for (let i = n, k = m; i > 0 && k > 0;) {
    if (sc[i][k] === sc[i - 1][k - 1] + (A[i - 1] === B[k - 1] ? 2 : -1)) {
      if (A[i - 1] === B[k - 1]) match[i - 1] = k - 1
      i--
      k--
    } else if (sc[i][k] === sc[i - 1][k] - 1) i--
    else k--
  }
  const out: { s: number; e: number }[] = []
  for (let i = 0; i < n; i++) {
    const k = match[i]
    if (k !== null) {
      out[i] = { s: heard[k].start * 1000, e: heard[k].end * 1000 }
      continue
    }
    // spread unmatched tokens evenly between the matched neighbours
    let a = i
    while (a < n && match[a] === null) a++
    const prev = i ? out[i - 1].e : 0,
      next = a < n ? heard[match[a]!].start * 1000 : prev + 400 * (a - i)
    const span = Math.max(120 * (a - i), next - prev),
      step = span / (a - i)
    for (let q = i; q < a; q++) out[q] = { s: prev + (q - i) * step, e: prev + (q - i + 1) * step - 20 }
    i = a - 1
  }
  const matched = match.filter(x => x !== null).length
  return { times: out, matched }
}

/** The speech generator sometimes leaves long stretches of silence. Shorten every silence over 0.9 s to 0.45 s. */
function squeeze(pcm: Int16Array) {
  const win = RATE / 50,
    quiet = 330 // 20 ms windows, about -40 dB
  const keep: Int16Array[] = []
  let runStart = -1,
    from = 0
  for (let i = 0; i <= pcm.length; i += win) {
    let mx = 0
    for (let k = i; k < Math.min(pcm.length, i + win); k++) mx = Math.max(mx, Math.abs(pcm[k]))
    const silent = i < pcm.length && mx < quiet
    if (silent && runStart < 0) runStart = i
    if (!silent && runStart >= 0) {
      if (i - runStart > RATE * 0.9) {
        const mid = runStart + Math.round(RATE * 0.225)
        keep.push(pcm.subarray(from, mid))
        from = i - Math.round(RATE * 0.225)
      }
      runStart = -1
    }
  }
  keep.push(pcm.subarray(from))
  const out = new Int16Array(keep.reduce((a, c) => a + c.length, 0))
  let o = 0
  for (const c of keep) {
    out.set(c, o)
    o += c.length
  }
  return out
}

const toks: { line: number; text: string }[] = SCRIPT.flatMap(([, text], line) =>
  text.split(' ').map(t => ({ line, text: t })),
)
console.log(`Voicing ${SCRIPT.length} lines, ${toks.length} words with ${TTS_MODEL}…`)
// pass a raw.wav from an earlier run to reuse its speech instead of generating it again
const reuse = process.argv[2]
let pcm = reuse
  ? (() => {
      const b = fs.readFileSync(reuse).subarray(44)
      return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))
    })()
  : await tts()
if (!reuse) wav(pcm, path.join(tmp, 'tts.wav'))
console.log(`  speech: ${(pcm.length / RATE).toFixed(1)} s${reuse ? ' (reused)' : ''}`)
pcm = squeeze(pcm)
console.log(`  after removing the generator's dead air: ${(pcm.length / RATE).toFixed(1)} s`)
const raw = path.join(tmp, 'raw.wav')
wav(pcm, raw)
const heard = await whisper(raw)
const { times, matched } = align(
  toks.map(t => t.text),
  heard,
)
console.log(`  aligned ${matched}/${toks.length} words to Whisper (${heard.length} heard)`)
if (matched < toks.length * 0.8)
  throw new Error('The generated speech does not follow the script closely enough. Run again.')

// widen the gaps the script asks for: insert silence in the middle of each natural gap
const firstTok = SCRIPT.map((_, line) => toks.findIndex(t => t.line === line))
const inserts: { at: number; ms: number }[] = []
SCRIPT.forEach(([, , gap], line) => {
  const i = firstTok[line]
  const start = times[i].s
  const prevEnd = i ? times[i - 1].e : 0
  const natural = start - prevEnd
  if (gap >= 1000 && natural < gap)
    inserts.push({ at: line === 0 ? 0 : prevEnd + natural / 2, ms: Math.round(gap - natural) })
})
const chunks: Int16Array[] = []
let from = 0
for (const ins of inserts) {
  const cut = Math.round((ins.at / 1000) * RATE)
  chunks.push(pcm.subarray(from, cut), new Int16Array(Math.round((ins.ms / 1000) * RATE)))
  from = cut
}
chunks.push(pcm.subarray(from), new Int16Array(RATE * 1.2))
const total = chunks.reduce((a, c) => a + c.length, 0)
const out = new Int16Array(total)
let o = 0
for (const c of chunks) {
  out.set(c, o)
  o += c.length
}
pcm = out
const shift = (ms: number) => ms + inserts.filter(x => x.at <= ms).reduce((a, x) => a + x.ms, 0)
const words = times.map(t => ({ s: Math.round(shift(t.s)), e: Math.round(shift(t.e)) }))
for (let i = 1; i < words.length; i++) if (words[i].s < words[i - 1].e) words[i].s = words[i - 1].e // keep words in order
words.forEach(w => {
  if (w.e <= w.s) w.e = w.s + 80
})
const duration = Math.round((pcm.length / RATE) * 1000)

// waveform peaks every 50 ms
const per = RATE / 20
const pk: number[] = []
for (let i = 0; i < pcm.length; i += per) {
  let mx = 0
  for (let k = i; k < Math.min(pcm.length, i + per); k++) mx = Math.max(mx, Math.abs(pcm[k]))
  pk.push(mx)
}
const top = Math.max(...pk) || 1
const peaks = pk.map(v => Math.round(Math.min(1, v / top) * 100) / 100)

const final = path.join(tmp, 'final.wav')
wav(pcm, final)
const m4a = path.join(ROOT, 'frontend/public/media/demo-voice.m4a')
// a touch of compression and loudness normalisation, like a finished podcast
execFileSync(ffmpegPath as unknown as string, [
  '-y',
  '-v',
  'error',
  '-i',
  final,
  '-af',
  'acompressor=threshold=-20dB:ratio=3:attack=10:release=200,loudnorm=I=-16:TP=-1.5:LRA=11',
  '-ar',
  '48000',
  '-c:a',
  'aac',
  '-b:a',
  '96k',
  m4a,
])
fs.writeFileSync(
  path.join(ROOT, 'shared/sample-voice.ts'),
  `// Generated by backend/src/dev/make-demo-voice.ts: word timings and waveform for frontend/public/media/demo-voice.m4a.\n` +
    `// One entry per space-separated word of SCRIPT in shared/sample.ts, in order. Do not edit by hand.\n` +
    `export const VOICE = ${JSON.stringify({ duration, words: words.map(w => [w.s, w.e]), peaks })}\n`,
)
console.log(
  `  wrote demo-voice.m4a (${(fs.statSync(m4a).size / 1e6).toFixed(2)} MB, ${(duration / 1000).toFixed(1)} s) and shared/sample-voice.ts`,
)
