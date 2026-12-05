// Text to speech for dubbed versions, through Gemini's speech models (the same free GEMINI_API_KEY).
// Each line is synthesised once and cached by its text, voice and model, so re-rendering a dub is free.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { run } from '../media/ffmpeg'

/** speech models to try in order; TTS_MODEL overrides the first */
const MODELS = [process.env.TTS_MODEL, 'gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-2.5-flash-preview-tts'].filter(Boolean) as string[]
export const VOICES = [
  { id: 'Kore', label: 'Kore (firm, mid)' }, { id: 'Puck', label: 'Puck (upbeat)' },
  { id: 'Charon', label: 'Charon (deep, calm)' }, { id: 'Aoede', label: 'Aoede (light, bright)' },
] as const
export const ttsOn = () => !!process.env.GEMINI_API_KEY?.trim()
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Speak one line; returns a 48 kHz stereo WAV file. */
export async function speak(text: string, voice: string, cacheDir: string, signal?: AbortSignal): Promise<string> {
  const key = process.env.GEMINI_API_KEY?.trim(); if (!key) throw new Error('Dubbing needs a GEMINI_API_KEY (free) in backend/.env.')
  fs.mkdirSync(cacheDir, { recursive: true })
  const out = path.join(cacheDir, crypto.createHash('sha1').update(`${voice}\n${text}`).digest('hex').slice(0, 20) + '.wav')
  if (fs.existsSync(out)) return out
  let lastErr = ''
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (signal?.aborted) throw new Error('Cancelled.')
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', signal, headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }),
      })
      if (res.status === 429 || res.status >= 500) {
        // rate limited: wait as long as the service asks (or back off), then try again
        const j = await res.json().catch(() => null) as any
        const hint = String(j?.error?.details?.find?.((d: any) => d.retryDelay)?.retryDelay ?? '').replace('s', '')
        lastErr = `${model}: ${res.status}`; await sleep(Math.min(30000, (Number(hint) || 2 ** attempt * 2) * 1000)); continue
      }
      if (res.status === 404 || res.status === 400) { lastErr = `${model}: ${res.status}`; break } // model not available: next one
      if (!res.ok) throw new Error(`Speech failed (${res.status}).`)
      const j = await res.json() as any
      const part = j.candidates?.[0]?.content?.parts?.find?.((p: any) => p.inlineData)?.inlineData
      if (!part?.data) { lastErr = `${model}: no audio`; break }
      const raw = out + '.part'; fs.writeFileSync(raw, Buffer.from(part.data, 'base64'))
      // newer models send WAV; older ones raw 16-bit PCM ("audio/L16;rate=24000")
      const pcm = /l16|pcm/i.test(part.mimeType ?? '') && !/wav/i.test(part.mimeType ?? '')
      const rate = Number(/rate=(\d+)/.exec(part.mimeType ?? '')?.[1] ?? 24000)
      await run('ffmpeg', ['-y', ...(pcm ? ['-f', 's16le', '-ar', String(rate), '-ac', '1'] : []), '-i', raw, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', out])
      fs.rmSync(raw, { force: true })
      return out
    }
  }
  throw new Error(`Speech synthesis failed (${lastErr || 'no model available'}).`)
}
