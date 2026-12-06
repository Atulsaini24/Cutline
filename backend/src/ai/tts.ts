// Text to speech for dubbed versions, through Gemini's speech models (the same free GEMINI_API_KEY).
// Each line is synthesised once and cached by its text, voice and model, so re-rendering a dub is free.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { run } from '../media/ffmpeg'

/** speech models to try in order; TTS_MODEL overrides the first */
const MODELS = [
  process.env.TTS_MODEL,
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
  'gemini-2.5-flash-preview-tts',
].filter(Boolean) as string[]
export const VOICES = [
  { id: 'Kore', label: 'Kore (firm, mid)' },
  { id: 'Puck', label: 'Puck (upbeat)' },
  { id: 'Charon', label: 'Charon (deep, calm)' },
  { id: 'Aoede', label: 'Aoede (light, bright)' },
] as const
export const ttsOn = () => !!process.env.GEMINI_API_KEY?.trim()
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/* Pacing: the free speech tier allows only a few requests a minute, so requests from this process are spaced
   out (TTS_RPM a minute, default 8) instead of firing together and being refused. When the service still says
   wait, every request in this process waits together, and the caller hears about it so it can say so. */
const rpm = () => Math.max(1, Number(process.env.TTS_RPM) || 8)
let nextAt = 0
export class QuotaError extends Error {
  constructor(
    msg: string,
    public daily: boolean,
  ) {
    super(msg)
  }
}
async function slot(signal: AbortSignal | undefined, onWait?: (ms: number) => void) {
  const t = Date.now()
  const at = Math.max(t, nextAt)
  nextAt = at + 60000 / rpm()
  if (at - t > 500) onWait?.(at - t)
  while (Date.now() < at) {
    if (signal?.aborted) throw new Error('Cancelled.')
    await sleep(Math.min(1000, at - Date.now()))
  }
}
/** the service asked us to hold off: push every later request back too */
const holdAll = (ms: number) => {
  nextAt = Math.max(nextAt, Date.now() + ms)
}

/** Speak one line; returns a 48 kHz stereo WAV file. */
export async function speak(
  text: string,
  voice: string,
  cacheDir: string,
  signal?: AbortSignal,
  onWait?: (ms: number) => void,
): Promise<string> {
  const key = process.env.GEMINI_API_KEY?.trim()
  if (!key) throw new Error('Dubbing needs a GEMINI_API_KEY (free) in backend/.env.')
  fs.mkdirSync(cacheDir, { recursive: true })
  const out = path.join(
    cacheDir,
    crypto.createHash('sha1').update(`${voice}\n${text}`).digest('hex').slice(0, 20) + '.wav',
  )
  if (fs.existsSync(out)) return out
  let lastErr = ''
  let limited = 0
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 5; attempt++) {
      if (signal?.aborted) throw new Error('Cancelled.')
      await slot(signal, onWait)
      const res = await fetch(
        `${(process.env.TTS_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '')}/models/${model}:generateContent`,
        {
          method: 'POST',
          signal,
          headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
            },
          }),
        },
      )
      if (res.status === 429 || res.status >= 500) {
        // rate limited: wait as long as the service asks (or back off), then try again
        const j = (await res.json().catch(() => null)) as any
        const hint = String(j?.error?.details?.find?.((d: any) => d.retryDelay)?.retryDelay ?? '').replace(
          's',
          '',
        )
        lastErr = `${model}: ${res.status}`
        if (res.status === 429) {
          limited++
          // a used-up daily allowance won't come back by waiting: say so instead of retrying for minutes
          if (/per ?day|PerDay|daily/i.test(JSON.stringify(j?.error ?? ''))) {
            lastErr = 'daily'
            break
          }
        }
        const wait = Math.min(65000, (Number(hint) || 2 ** attempt * 3) * 1000)
        if (res.status === 429) holdAll(wait)
        else await sleep(wait)
        continue
      }
      if (res.status === 404 || res.status === 400) {
        lastErr = `${model}: ${res.status}`
        break
      } // model not available: next one
      if (!res.ok) throw new Error(`Speech failed (${res.status}).`)
      const j = (await res.json()) as any
      const part = j.candidates?.[0]?.content?.parts?.find?.((p: any) => p.inlineData)?.inlineData
      if (!part?.data) {
        lastErr = `${model}: no audio`
        break
      }
      const raw = out + '.part'
      fs.writeFileSync(raw, Buffer.from(part.data, 'base64'))
      // newer models send WAV; older ones raw 16-bit PCM ("audio/L16;rate=24000")
      const pcm = /l16|pcm/i.test(part.mimeType ?? '') && !/wav/i.test(part.mimeType ?? '')
      const rate = Number(/rate=(\d+)/.exec(part.mimeType ?? '')?.[1] ?? 24000)
      await run('ffmpeg', [
        '-y',
        ...(pcm ? ['-f', 's16le', '-ar', String(rate), '-ac', '1'] : []),
        '-i',
        raw,
        '-ar',
        '48000',
        '-ac',
        '2',
        '-c:a',
        'pcm_s16le',
        out,
      ])
      fs.rmSync(raw, { force: true })
      return out
    }
  }
  if (lastErr === 'daily')
    throw new QuotaError(
      'The free speech allowance for today is used up. The lines spoken so far are saved: render the dub again tomorrow (or with a paid key) and it carries on from there.',
      true,
    )
  if (limited)
    throw new QuotaError(
      'The speech service kept asking us to slow down. The lines spoken so far are saved: render the dub again in a few minutes and it carries on from there. Setting TTS_RPM lower in backend/.env spaces requests out more.',
      false,
    )
  throw new Error(`Speech synthesis failed (${lastErr || 'no model available'}).`)
}
