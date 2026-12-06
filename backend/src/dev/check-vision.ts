// Dev check for the vision pass: npx tsx src/dev/check-vision.ts <tmp.mp4> with the server running and a GEMINI_API_KEY set.
// Upload a varied clip, wait for processing and the vision pass, then search frames and ask the agent.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import ffmpegPath from 'ffmpeg-static'
const BASE = process.env.API ?? 'http://localhost:8787/api'
let token = ''
const M = path.resolve(import.meta.dirname, '../../../frontend/public/media') + path.sep
async function call(method: string, url: string, body?: unknown, raw?: Buffer) {
  const res = await fetch(BASE + url, {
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
  return {
    status: res.status,
    j: res.headers.get('content-type')?.includes('json') ? ((await res.json()) as any) : null,
  }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const out = process.argv[2] ?? 'vision-check.mp4'
const clips = ['host', 'console', 'duo', 'mic', 'studio']
const args = ['-y']
clips.forEach(c => args.push('-i', M + c + '.mp4'))
const f =
  clips
    .map(
      (_, i) =>
        `[${i}:v]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,setsar=1,fps=25,trim=0:5,setpts=PTS-STARTPTS[v${i}]`,
    )
    .join(';') +
  ';' +
  clips.map((_, i) => `[v${i}]`).join('') +
  `concat=n=${clips.length}:v=1:a=0[v]`
execFileSync(ffmpegPath as any, [
  ...args,
  '-f',
  'lavfi',
  '-i',
  "aevalsrc='0.3*sin(2*PI*300*t)*lt(mod(t,5),3)':s=44100:d=25",
  '-filter_complex',
  f,
  '-map',
  '[v]',
  '-map',
  `${clips.length}:a`,
  '-shortest',
  '-c:v',
  'libx264',
  '-preset',
  'ultrafast',
  '-c:a',
  'aac',
  out,
])
;(async () => {
  token = (
    await call('POST', '/auth/register', {
      email: `vis${Date.now()}@example.com`,
      name: 'Vision check',
      password: 'password123',
    })
  ).j.token
  const file = fs.readFileSync(out)
  const proj = (await call('POST', '/projects', { title: 'Vision check' })).j.project
  const up = (
    await call('POST', `/projects/${proj.id}/uploads`, {
      fileName: 'v.mp4',
      size: file.length,
      partSize: 8 * 1024 * 1024,
    })
  ).j
  for (let n = 0; n < up.partsTotal; n++)
    await call(
      'PUT',
      `/uploads/${up.uploadId}/parts/${n}`,
      undefined,
      file.subarray(n * 8 * 1024 * 1024, (n + 1) * 8 * 1024 * 1024),
    )
  await call('POST', `/uploads/${up.uploadId}/complete`)
  const t0 = Date.now()
  for (;;) {
    const r = await call('GET', `/projects/${proj.id}`)
    if (r.j.project.status === 'ready') break
    if (r.j.project.status === 'failed') throw new Error(r.j.project.error)
    await sleep(800)
  }
  console.log('ready after', Date.now() - t0, 'ms')
  let fr: any
  for (;;) {
    fr = (await call('GET', `/projects/${proj.id}/frames`)).j
    if (fr.frames.length || fr.job?.status === 'failed') break
    await sleep(1500)
  }
  console.log(
    'vision',
    fr.job?.status,
    'after',
    Date.now() - t0,
    'ms;',
    fr.frames.length,
    'frames, step',
    fr.step,
  )
  for (const x of fr.frames) console.log(' ', x.t, x.text)
  const img = await fetch(`${BASE}/projects/${proj.id}/frames/2?token=${token}`)
  console.log('thumbnail', img.status, img.headers.get('content-type'))
  const a = (
    await call('POST', `/projects/${proj.id}/agent`, {
      instruction: 'Find every moment where a laptop is visible on screen',
    })
  ).j
  console.log(
    'agent',
    a.provider,
    '|',
    a.plan?.summary,
    '|',
    a.plan?.answer,
    '|',
    JSON.stringify(a.plan?.moments),
  )
  console.log('cleanup', (await call('DELETE', '/me', { password: 'password123' })).status)
})().catch(e => {
  console.error('FAILED', e)
  process.exit(1)
})
