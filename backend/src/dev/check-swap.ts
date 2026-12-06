/* End-to-end: swap one piece of a finished montage, and make an exact preview.
   - the swapped video keeps its length, and every edit made before the swap is still there;
   - the exact preview is a few seconds long, isn't listed with exports, and a second one replaces the first.
   Run against a running server: npx tsx src/dev/check-swap.ts */
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.API ?? 'http://localhost:8787/api'
let token = ''
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`)
  if (!ok) process.exitCode = 1
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const call = async (method: string, url: string, body?: unknown, raw?: Buffer) => {
  const r = await fetch(BASE + url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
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
const M = path.resolve(import.meta.dirname, '../../../frontend/public/media')
async function waitIdle(pid: string, label: string, ms = 240_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const d = await call('GET', `/projects/${pid}`)
    if (
      d.project.status === 'ready' &&
      d.index &&
      (!d.project.job || ['done', 'failed', 'canceled'].includes(d.project.job.status))
    )
      return d
    if (d.project.status === 'failed') throw new Error(`${label}: ${d.project.error}`)
    await sleep(1500)
  }
  throw new Error(`${label}: timed out`)
}

token = (
  await call('POST', '/auth/register', {
    email: `swap${Date.now()}@example.com`,
    name: 'Swap check',
    password: 'password123',
  })
).token
try {
  const pid = (await call('POST', '/projects', { title: 'Swap check' })).project.id
  const ids: string[] = []
  for (const f of ['studio.mp4', 'console.jpg', 'host.jpg', 'mic.mp4'])
    ids.push(
      (
        await call(
          'POST',
          `/projects/${pid}/montage/files?name=${f}`,
          undefined,
          fs.readFileSync(path.join(M, f)),
        )
      ).file.id,
    )
  await call('POST', `/projects/${pid}/montage`, {
    prompt: 'a 12 second video, 16:9, no music',
    aspect: '16:9',
  })
  await sleep(2000)
  let d = await waitIdle(pid, 'make')
  const m0 = (await call('GET', `/projects/${pid}/montage`)).montage
  const dur0 = d.project.duration
  // an edit before the swap: a marker
  const head0 = (
    await call('POST', `/projects/${pid}/ops`, {
      baseHead: d.project.head,
      ops: [{ type: 'addMarker', author: 'user', label: 'mine', p: { id: 'mine', at: 2000, label: 'Mine' } }],
    })
  ).head
  const k = m0.plan.pieces.findIndex((p: any) => p.file !== ids[2])
  const other =
    ids.find(x => x !== m0.plan.pieces[k].file && x === ids[2]) ??
    ids.find(x => x !== m0.plan.pieces[k].file)!
  await call('POST', `/projects/${pid}/montage/pieces/${k}`, { file: other })
  await sleep(2000)
  d = await waitIdle(pid, 'swap')
  const m1 = (await call('GET', `/projects/${pid}/montage`)).montage
  check(m1.plan.pieces[k].file === other, `piece ${k + 1} now uses the new file`)
  check(Math.abs(d.project.duration - dur0) < 120, `length kept: ${d.project.duration} ms vs ${dur0} ms`)
  check(
    d.project.head === head0 && d.ops.some((o: any) => o.type === 'addMarker' && o.p.id === 'mine'),
    'edits made before the swap are all still there',
  )
  // exact preview
  const pv = await call('POST', `/projects/${pid}/preview`, { at: 4000 })
  let r: any = null
  const t0 = Date.now()
  while (Date.now() - t0 < 120_000) {
    r = (await call('GET', '/renders')).renders
    const mine = await fetch(`${BASE}/renders/${pv.render.id}/file`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (mine.ok) {
      const buf = Buffer.from(await mine.arrayBuffer())
      check(
        buf.length > 10_000,
        `exact preview made (${Math.round(buf.length / 1024)} KB) in ${((Date.now() - t0) / 1000).toFixed(1)} s`,
      )
      break
    }
    await sleep(1000)
  }
  check(
    pv.to - pv.from <= 5000 && pv.to - pv.from >= 3000,
    `it covers ${((pv.to - pv.from) / 1000).toFixed(1)} s around the playhead`,
  )
  check(!r.some((x: any) => x.id === pv.render.id), 'it isn’t listed with exports')
  const pv2 = await call('POST', `/projects/${pid}/preview`, { at: 8000 })
  const gone = await fetch(`${BASE}/renders/${pv.render.id}/file`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  check(gone.status === 404 && pv2.render.id !== pv.render.id, 'a new preview replaces the old one')
} finally {
  await call('DELETE', '/me', { password: 'password123' }).catch(e => console.warn('cleanup:', e.message))
}
console.log(process.exitCode ? 'FAIL' : 'PASS')
