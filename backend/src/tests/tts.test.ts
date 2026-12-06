/* Dubbing at the speech service's limits, against a stand-in server (no real quota is used): a "slow down"
   is waited out and the line still gets spoken; a used-up daily allowance fails at once with a clear reason. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

let mode: 'busy-once' | 'daily' = 'busy-once'
let hits = 0
const pcm = Buffer.alloc(24000 * 2 * 0.4) // 0.4 s of 24 kHz 16-bit silence
const server = http.createServer((req, res) => {
  hits++
  req.resume()
  req.on('end', () => {
    if (mode === 'daily') {
      res.writeHead(429, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            message: 'Quota exceeded for metric generate_requests_per_model_per_day',
            details: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel' }],
          },
        }),
      )
      return
    }
    if (hits === 1) {
      res.writeHead(429, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { details: [{ retryDelay: '1s' }] } }))
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ inlineData: { mimeType: 'audio/L16;rate=24000', data: pcm.toString('base64') } }],
            },
          },
        ],
      }),
    )
  })
})
const ready = new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()))
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tts-test-'))

test('a "slow down" from the speech service is waited out, and the waiting is reported', async () => {
  await ready
  process.env.TTS_BASE_URL = `http://127.0.0.1:${(server.address() as any).port}`
  process.env.GEMINI_API_KEY = 'test-key'
  process.env.TTS_RPM = '600'
  const { speak } = await import('../ai/tts')
  const waits: number[] = []
  const t0 = Date.now()
  const out = await speak('Hello there.', 'Kore', dir, undefined, ms => waits.push(ms))
  assert.ok(fs.existsSync(out), 'the line was spoken')
  assert.ok(Date.now() - t0 >= 900, 'it waited as long as asked')
  assert.ok(waits.length >= 1, 'the wait was reported')
  // the same line again comes from the cache: no request
  const before = hits
  await speak('Hello there.', 'Kore', dir)
  assert.equal(hits, before)
})
test('a used-up daily allowance fails straight away with a reason, not after minutes of retries', async () => {
  mode = 'daily'
  const { speak, QuotaError } = await import('../ai/tts')
  const t0 = Date.now()
  await assert.rejects(
    speak('Another line.', 'Kore', dir),
    (e: any) => e instanceof QuotaError && e.daily && /allowance for today/.test(e.message),
  )
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`)
  server.close()
  fs.rmSync(dir, { recursive: true, force: true })
})
