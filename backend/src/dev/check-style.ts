// End-to-end style check against the running server: npx tsx src/dev/check-style.ts
// Builds a reference with fast cuts, a warm grade and burned-in all-caps captions, measures it, and checks
// the profile; then confirms the reference file was deleted.
import 'dotenv/config'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import ffmpegPath from 'ffmpeg-static'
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
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const M = path.resolve(import.meta.dirname, '../../../frontend/public/media') + path.sep
const FONT = path
  .resolve(
    import.meta.dirname,
    '../../assets/fonts',
    fs
      .readdirSync(path.resolve(import.meta.dirname, '../../assets/fonts'))
      .find(f => /\.(ttf|otf)$/i.test(f))!,
  )
  .split(path.sep)
  .join('/')
  .replace(':', String.raw`\:`)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-style-'))
try {
  const clips = ['host', 'console', 'duo', 'mic', 'studio', 'host', 'mic', 'duo']
  const ref = path.join(dir, 'ref.mp4')
  const args = ['-y', '-loglevel', 'error']
  clips.forEach(c => args.push('-i', M + c + '.mp4'))
  const words = [
    'THIS MIC IS CHEAP',
    'BUT LISTEN',
    'TO THIS',
    'NO WAY',
    'IT SOUNDS',
    'INCREDIBLE',
    'TRUST ME',
    'SUBSCRIBE',
  ]
  const f =
    clips
      .map(
        (_, i) =>
          `[${i}:v]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,setsar=1,fps=25,trim=0:2,setpts=PTS-STARTPTS,colorbalance=rs=.12:bs=-.12:rm=.08:bm=-.08,drawtext=fontfile='${FONT}':text='${words[i]}':fontcolor=white:fontsize=64:borderw=4:x=(w-tw)/2:y=h-140[v${i}]`,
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
    "aevalsrc='0.8*sin(2*PI*220*t)*lt(mod(t,2),1.7)':s=44100:d=16",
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
    ref,
  ])
  token = (
    await call('POST', '/auth/register', {
      email: `style${Date.now()}@example.com`,
      name: 'Style check',
      password: 'password123',
    })
  ).token
  const proj = (await call('POST', '/projects', { title: 'Style check' })).project
  const t0 = Date.now()
  await call('POST', `/projects/${proj.id}/style?name=Fast%20reference`, undefined, fs.readFileSync(ref))
  let s: any
  for (;;) {
    s = await call('GET', `/projects/${proj.id}/style`)
    if (s.profile || s.job?.status === 'failed') break
    await sleep(700)
  }
  if (!s.profile) throw new Error(s.job?.error)
  console.log(`measured in ${Date.now() - t0} ms:`, JSON.stringify(s.profile))
  const left = fs.readdirSync(
    path.resolve(process.env.STORAGE_DIR ?? './storage', 'projects', proj.id, 'style-in'),
  ).length
  console.log('reference files left on the server:', left)
  if (left) throw new Error('reference not deleted')
  console.log('PASS')
} catch (e) {
  console.error('FAIL', (e as Error).message)
  process.exitCode = 1
} finally {
  if (token) await call('DELETE', '/me', { password: 'password123' }).catch(() => {})
  fs.rmSync(dir, { recursive: true, force: true })
}
