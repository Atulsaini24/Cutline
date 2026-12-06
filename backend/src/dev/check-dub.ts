// End-to-end dub check against the running server (needs GEMINI_API_KEY and a transcription key):
//   npx tsx src/dev/check-dub.ts
// Makes a short English talking clip with the speech model, uploads it, then renders a Spanish dub.
import 'dotenv/config'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import ffmpegPath from 'ffmpeg-static'
import { speak } from '../ai/tts'
const BASE = process.env.API ?? 'http://localhost:8787/api'
let token = ''
const call = async (method: string, url: string, body?: unknown, raw?: Buffer) => {
  const r = await fetch(BASE + url, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(raw
        ? { 'Content-Type': 'application/octet-stream' }
        : body
          ? { 'Content-Type': 'application/json' }
          : {}),
    },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  })
  const j = (await r.json().catch(() => null)) as any
  if (!r.ok) throw new Error(`${url}: ${r.status} ${j?.error}`)
  return j
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-dub-'))
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
try {
  const wav = await speak(
    'Welcome back to the studio. Today we test a cheap microphone against an expensive one. The results surprised all of us.',
    'Charon',
    dir,
  )
  const mp4 = path.join(dir, 'talk.mp4')
  execFileSync(ffmpegPath as any, [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=0x223344:s=1280x720:r=30',
    '-i',
    wav,
    '-shortest',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-c:a',
    'aac',
    mp4,
  ])
  token = (
    await call('POST', '/auth/register', {
      email: `dub${Date.now()}@example.com`,
      name: 'Dub check',
      password: 'password123',
    })
  ).token
  const buf = fs.readFileSync(mp4)
  const proj = (await call('POST', '/projects', { title: 'Dub check' })).project
  const up = await call('POST', `/projects/${proj.id}/uploads`, {
    fileName: 'talk.mp4',
    size: buf.length,
    partSize: 8 << 20,
  })
  await call('PUT', `/uploads/${up.uploadId}/parts/0`, undefined, buf)
  await call('POST', `/uploads/${up.uploadId}/complete`)
  let d: any
  for (;;) {
    d = await call('GET', `/projects/${proj.id}`)
    if (d.project.status === 'ready') break
    if (d.project.status === 'failed') throw new Error(d.project.error)
    await sleep(700)
  }
  console.log('transcript:', d.index.words.map((w: any) => w.text).join(' '))
  const t0 = Date.now()
  const r = (
    await call('POST', `/projects/${proj.id}/renders`, {
      targets: ['main'],
      resolution: '720',
      dub: { lang: 'Spanish', voice: 'Puck' },
    })
  ).renders[0]
  for (;;) {
    const x = (await call('GET', '/renders')).renders.find((y: any) => y.id === r.id)
    if (x.status === 'ready') {
      console.log(`dub ready in ${Date.now() - t0} ms: "${x.title}", ${x.duration} ms\n  ${x.note}`)
      if (process.env.SAVE_TO)
        fs.writeFileSync(
          path.join(process.env.SAVE_TO, 'dub.mp4'),
          Buffer.from(await (await fetch(`${BASE}/renders/${r.id}/file?token=${token}`)).arrayBuffer()),
        )
      break
    }
    if (x.status === 'failed') throw new Error(x.error)
    await sleep(1000)
  }
  console.log('PASS')
} catch (e) {
  console.error('FAIL', (e as Error).message)
  process.exitCode = 1
} finally {
  if (token) await call('DELETE', '/me', { password: 'password123' }).catch(() => {})
  fs.rmSync(dir, { recursive: true, force: true })
}
