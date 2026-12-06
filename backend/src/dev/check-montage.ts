// End-to-end check of "clips and photos into one video" against the running server: npx tsx src/dev/check-montage.ts
// Uploads three clips and two photos, asks for a short vertical reel with a title, waits for the video to be made
// and indexed, then checks the joined video's shape and length, the edits the plan made, and that it exports.
import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { probe } from '../media/ffmpeg'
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
const M = path.resolve(import.meta.dirname, '../../../frontend/public/media')
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`)
  if (!ok) process.exitCode = 1
}
try {
  token = (
    await call('POST', '/auth/register', {
      email: `montage${Date.now()}@example.com`,
      name: 'Montage check',
      password: 'password123',
    })
  ).token
  const proj = (await call('POST', '/projects', { title: 'Montage check' })).project
  const files = ['studio.mp4', 'console.jpg', 'mic.mp4', 'host.jpg', 'duo.mp4']
  for (const f of files)
    await call(
      'POST',
      `/projects/${proj.id}/montage/files?name=${f}`,
      undefined,
      fs.readFileSync(path.join(M, f)),
    )
  const t0 = Date.now()
  await call('POST', `/projects/${proj.id}/montage`, {
    prompt: 'A 15 second upbeat vertical reel titled "Studio day"',
  })
  let p: any
  for (;;) {
    await sleep(1000)
    p = await call('GET', `/projects/${proj.id}`)
    if (p.project.status === 'ready' && p.ops.length) break
    if (p.project.status === 'failed') throw new Error(p.project.error)
    if (Date.now() - t0 > 240_000) throw new Error('timed out')
  }
  const m = (await call('GET', `/projects/${proj.id}/montage`)).montage
  console.log(`made and indexed in ${Date.now() - t0} ms, planned by ${m.planner}: ${m.plan.summary}`)
  const total = m.plan.pieces.reduce((a: number, x: any) => a + x.e - x.s, 0)
  check(m.plan.pieces.length >= 5, `${m.plan.pieces.length} pieces from 5 files`)
  check(m.plan.aspect === '9:16', `format ${m.plan.aspect}`)
  check(
    Math.abs(p.project.duration - total) < 400,
    `joined video ${p.project.duration} ms vs plan ${total} ms`,
  )
  check(
    p.project.asset.width === 1080 && p.project.asset.height === 1920,
    `source is ${p.project.asset.width}x${p.project.asset.height}`,
  )
  const kinds = p.ops.map((o: any) => o.type)
  check(
    kinds.filter((k: string) => k === 'split').length === m.plan.pieces.length - 1,
    `${kinds.filter((k: string) => k === 'split').length} splits, one clip per piece`,
  )
  check(!m.plan.transition || kinds.includes('setTransition'), `transitions: ${m.plan.transition ?? 'none'}`)
  check(
    kinds.includes('addText') && p.ops.some((o: any) => o.type === 'addText' && /studio day/i.test(o.p.text)),
    'title “Studio day” added',
  )
  check(new Set(p.ops.map((o: any) => o.runId)).size === 1, 'all plan edits are one undoable AI run')
  const r = (await call('POST', `/projects/${proj.id}/renders`, { targets: ['main'], resolution: '720' }))
    .renders[0]
  let rr: any
  for (;;) {
    await sleep(1000)
    rr = (await call('GET', '/renders')).renders.find((x: any) => x.id === r.id)
    if (rr.status === 'ready' || rr.status === 'failed') break
  }
  check(rr.status === 'ready', `exported: ${rr.status} ${rr.error ?? ''} (${rr.note ?? ''})`)
  if (rr.status === 'ready') check(Math.abs(rr.duration - total) < 600, `export ${rr.duration} ms`)
  console.log(process.exitCode ? 'FAIL' : 'PASS')
} catch (e) {
  console.error('FAIL', (e as Error).message)
  process.exitCode = 1
} finally {
  if (token) await call('DELETE', '/me', { password: 'password123' }).catch(() => {})
}
