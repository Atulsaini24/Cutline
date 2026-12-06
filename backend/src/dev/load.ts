/* Load test: many people editing at once. Each virtual user gets a project with a short real clip and then
   edits in a loop (commit an edit, read the project back, list projects), the way the editor talks to the
   server. Reports requests a second, p50/p95/p99 response times and errors, then deletes everything it made.
   It doesn't time uploads, processing or the AI: those are bounded by ffmpeg and the AI providers.
     USERS=20 SECONDS=30 API=http://localhost:8787/api npx tsx src/dev/load.ts */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { run } from '../media/ffmpeg'

const BASE = process.env.API ?? 'http://localhost:8787/api'
const USERS = Number(process.env.USERS ?? 20)
const SECONDS = Number(process.env.SECONDS ?? 30)
const times: Record<string, number[]> = {}
const errs = new Map<string, number>()
let errors = 0

async function call(token: string, method: string, url: string, body?: unknown, name = url) {
  const t0 = performance.now()
  const r = await fetch(BASE + url, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const j = (await r.json().catch(() => null)) as any
  if (name !== 'setup') (times[name] ??= []).push(performance.now() - t0)
  if (!r.ok) {
    errors++
    const k = `${name} ${r.status}`
    errs.set(k, (errs.get(k) ?? 0) + 1)
    throw new Error(`${url}: ${r.status} ${j?.error}`)
  }
  return j
}
const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))] : 0
}

const stamp = Date.now()
const pw = 'password123'
console.log(`Load test: ${USERS} users for ${SECONDS} s against ${BASE}`)

// sign-ups are rate limited (10 an hour), so the virtual users share two accounts, each on its own project
const accounts = await Promise.all(
  [0, 1].map(
    async i =>
      (
        await call(
          '',
          'POST',
          '/auth/register',
          { email: `load${stamp}-${i}@example.com`, name: `Load ${i}`, password: pw },
          'register',
        )
      ).token as string,
  ),
)

try {
  // each project gets a short real clip, so its edits are checked against a real recording (setup, not timed)
  const clip = path.join(os.tmpdir(), `cutline-load-${stamp}.mp4`)
  await run('ffmpeg', [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=320x180:rate=15:duration=6',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=6',
    '-shortest',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-c:a',
    'aac',
    clip,
  ])
  const bytes = fs.readFileSync(clip)
  fs.rmSync(clip, { force: true })

  const users = await Promise.all(
    Array.from({ length: USERS }, async (_, i) => {
      const token = accounts[i % 2]
      const pid = (await call(token, 'POST', '/projects', { title: `Load ${i}` }, 'create project')).project
        .id
      const up = await call(
        token,
        'POST',
        `/projects/${pid}/uploads`,
        { fileName: 'load.mp4', size: bytes.length, partSize: Math.max(262144, bytes.length) },
        'setup',
      )
      const r = await fetch(`${BASE}/uploads/${up.uploadId}/parts/0`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
        body: bytes,
      })
      if (!r.ok) throw new Error(`upload part: ${r.status}`)
      await call(token, 'POST', `/uploads/${up.uploadId}/complete`, undefined, 'setup')
      for (let t = 0; t < 600; t++) {
        const d = await call(token, 'GET', `/projects/${pid}`, undefined, 'setup')
        if (d.project.status === 'ready' && d.index) return { token, pid, head: d.project.head as number }
        await new Promise(res => setTimeout(res, 1000))
      }
      throw new Error('a test project never finished processing')
    }),
  )
  console.log(`Set up ${USERS} projects with a short clip each. Editing now…`)

  const until = Date.now() + SECONDS * 1000
  let edits = 0
  await Promise.all(
    users.map(async u => {
      let k = 0
      while (Date.now() < until) {
        try {
          k++
          const at = 500 + (k % 50) * 100
          const r = await call(
            u.token,
            'POST',
            `/projects/${u.pid}/ops`,
            {
              baseHead: u.head,
              ops: [
                {
                  type: 'addMarker',
                  author: 'user',
                  label: 'm',
                  p: { id: `m${k}`, at, label: `Marker ${k}` },
                },
              ],
            },
            'commit edit',
          )
          u.head = r.head
          edits++
          await call(u.token, 'GET', `/projects/${u.pid}`, undefined, 'open project')
          if (k % 5 === 0) await call(u.token, 'GET', '/projects', undefined, 'list projects')
        } catch {
          await new Promise(res => setTimeout(res, 200))
        }
      }
    }),
  )

  const all = Object.entries(times)
    .filter(([n]) => n !== 'register' && n !== 'create project')
    .flatMap(([, xs]) => xs)
  console.log(
    `\n${all.length} editing requests in ${SECONDS} s = ${(all.length / SECONDS).toFixed(0)} a second, ` +
      `${edits} edits committed, ${errors} errors`,
  )
  for (const [name, xs] of Object.entries(times)) {
    console.log(
      `  ${name.padEnd(16)} n=${String(xs.length).padStart(5)}  p50 ${q(xs, 0.5).toFixed(0).padStart(4)} ms` +
        `  p95 ${q(xs, 0.95).toFixed(0).padStart(4)} ms  p99 ${q(xs, 0.99).toFixed(0).padStart(4)} ms`,
    )
  }
  for (const [k, n] of errs) console.log(`  error: ${k} ×${n}`)
  if (errors > all.length * 0.01) process.exitCode = 1
} finally {
  for (const t of accounts) {
    await call(t, 'DELETE', '/me', { password: pw }, 'setup').catch(e => console.warn('cleanup:', e.message))
  }
  console.log('Deleted the test accounts.')
}
