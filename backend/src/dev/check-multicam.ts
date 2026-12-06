// End-to-end multi-cam check against the running server: npx tsx src/dev/check-multicam.ts
// Makes a 40 s main recording and an "angle" whose sound is the same, starting 7.3 s in (a solid red picture),
// checks the server finds the 7.3 s offset by sound, switches to the angle from 10 s to 20 s, exports, and
// checks the exported frames show the angle only there.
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
const ff = (args: string[]) => execFileSync(ffmpegPath as any, ['-y', '-loglevel', 'error', ...args])
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`)
  if (!ok) process.exitCode = 1
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-mc-'))
// real speech (the demo's voice track), as two cameras in one room would both hear it
const VOICE = path.resolve(import.meta.dirname, '../../../frontend/public/media/demo-voice.m4a')
try {
  const main = path.join(dir, 'main.mp4'),
    angle = path.join(dir, 'angle.mp4')
  ff([
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=1280x720:rate=30:duration=40',
    '-i',
    VOICE,
    '-t',
    '40',
    '-shortest',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    main,
  ])
  ff([
    '-f',
    'lavfi',
    '-i',
    'color=c=red:size=1280x720:rate=30:duration=25',
    '-ss',
    '7.3',
    '-t',
    '25',
    '-i',
    main,
    '-filter_complex',
    '[1:a]volume=0.8[a];anoisesrc=d=25:a=0.02:r=48000[n];[a][n]amix=inputs=2:duration=first[ao]',
    '-map',
    '0:v',
    '-map',
    '[ao]',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    angle,
  ])
  token = (
    await call('POST', '/auth/register', {
      email: `mc${Date.now()}@example.com`,
      name: 'Multicam check',
      password: 'password123',
    })
  ).token
  const proj = (await call('POST', '/projects', { title: 'Multicam check' })).project
  const buf = fs.readFileSync(main)
  const up = await call('POST', `/projects/${proj.id}/uploads`, { fileName: 'main.mp4', size: buf.length })
  for (let n = 0; n < up.partsTotal; n++)
    await call(
      'PUT',
      `/uploads/${up.uploadId}/parts/${n}`,
      undefined,
      buf.subarray(n * up.partSize, (n + 1) * up.partSize),
    )
  await call('POST', `/uploads/${up.uploadId}/complete`)
  for (;;) {
    await sleep(800)
    const p = await call('GET', `/projects/${proj.id}`)
    if (p.project.status === 'ready') break
    if (p.project.status === 'failed') throw new Error(p.project.error)
  }
  const t0 = Date.now()
  await call('POST', `/projects/${proj.id}/angles?name=Red%20cam.mp4`, undefined, fs.readFileSync(angle))
  let p: any
  for (;;) {
    await sleep(800)
    p = await call('GET', `/projects/${proj.id}`)
    if (p.ops.some((o: any) => o.type === 'addAngle')) break
    if (Date.now() - t0 > 120_000) throw new Error('angle never added')
  }
  const a = p.ops.find((o: any) => o.type === 'addAngle').p.angle
  console.log(`angle added in ${Date.now() - t0} ms: offset ${a.offset} ms, confidence ${a.conf}`)
  check(Math.abs(a.offset - 7300) <= 30, `lined up by sound at ${a.offset} ms (expected 7300)`)
  check(a.conf >= 0.35, `confident match (${a.conf})`)
  const head = p.project.head
  await call('POST', `/projects/${proj.id}/ops`, {
    baseHead: head,
    ops: [
      { type: 'camCut', author: 'user', label: 'to red', p: { at: 10000, cam: a.id } },
      { type: 'camCut', author: 'user', label: 'back to main', p: { at: 20000, cam: 'main' } },
    ],
  })
  const r = (await call('POST', `/projects/${proj.id}/renders`, { targets: ['main'], resolution: '720' }))
    .renders[0]
  let rr: any
  for (;;) {
    await sleep(1000)
    rr = (await call('GET', '/renders')).renders.find((x: any) => x.id === r.id)
    if (rr.status === 'ready' || rr.status === 'failed') break
  }
  check(rr.status === 'ready', `exported (${rr.note ?? rr.error})`)
  const out = path.join(dir, 'out.mp4')
  fs.writeFileSync(
    out,
    Buffer.from(
      await (
        await fetch(`${BASE}/renders/${r.id}/file`, { headers: { Authorization: `Bearer ${token}` } })
      ).arrayBuffer(),
    ),
  )
  const rgb = (sec: number) => {
    const b = execFileSync(ffmpegPath as any, [
      '-loglevel',
      'error',
      '-ss',
      String(sec),
      '-i',
      out,
      '-frames:v',
      '1',
      '-vf',
      'scale=1:1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ])
    return [...b]
  }
  const red = (c: number[]) => c[0] > 180 && c[1] < 60 && c[2] < 60
  for (const [sec, want] of [
    [5, false],
    [12, true],
    [18, true],
    [25, false],
  ] as const) {
    const c = rgb(sec)
    check(red(c) === want, `${sec} s shows the ${want ? 'angle' : 'main camera'} (rgb ${c.join(',')})`)
  }
  check(Math.abs(rr.duration - 40000) < 300, `length ${rr.duration} ms`)
  console.log(process.exitCode ? 'FAIL' : 'PASS')
} catch (e) {
  console.error('FAIL', (e as Error).message)
  process.exitCode = 1
} finally {
  if (token) await call('DELETE', '/me', { password: 'password123' }).catch(() => {})
  fs.rmSync(dir, { recursive: true, force: true })
}
