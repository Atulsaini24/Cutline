/* End-to-end check of Cloudinary storage: the whole app, a real upload, processing and an export, then the
   project's folder is wiped (what a free host does on restart) and everything must still work.
   - by default against a stand-in Cloudinary (no account needed), on a temporary storage folder and database;
   - REAL=1 uses the CLOUDINARY_URL in backend/.env, so it checks your real account. It uploads a 300 KB clip and
     its copies, and deletes them all at the end.
     npx tsx src/dev/check-cloud.ts          REAL=1 npx tsx src/dev/check-cloud.ts */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fakeCloudinary } from './fake-cloudinary'

const real = process.env.REAL === '1'
const fake = real ? null : await fakeCloudinary()
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-cloudcheck-'))
Object.assign(process.env, {
  PORT: '8797',
  STORAGE_DIR: tmp,
  DATABASE_URL: '',
  CORS_ORIGIN: 'http://localhost:8797',
  ...(fake ? fake.env : {}),
  ...(real ? { CLOUDINARY_FOLDER: `cutline-check-${Date.now()}` } : {}),
})
await import('../server')
const { config } = await import('../config')
const { db } = await import('../db')
const { dirs } = await import('../storage')
if (!config.cloudinary) {
  console.log('No CLOUDINARY_URL in backend/.env, so there is nothing real to check. Run it without REAL=1.')
  process.exit(1)
}
console.log(
  `Checking Cloudinary storage against ${real ? `your account (${config.cloudinary.cloud})` : 'a stand-in'}`,
)

const BASE = `http://localhost:8797/api`
let token = ''
let failed = false
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`)
  if (!ok) failed = true
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const call = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(BASE + url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const j = (await r.json().catch(() => null)) as any
  if (!r.ok) throw new Error(`${url}: ${r.status} ${j?.error}`)
  return j
}
const stored = async (pid: string) =>
  (
    (await db.prepare('SELECT path, error FROM cloud_files WHERE project_id = ?').all(pid)) as {
      path: string
      error: string | null
    }[]
  ).filter(r => !r.error)
async function waitFor<T>(what: string, fn: () => Promise<T | null>, ms = 180_000): Promise<T> {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const v = await fn()
    if (v) return v
    await sleep(1000)
  }
  throw new Error(`${what}: timed out`)
}

await sleep(500)
token = (
  await call('POST', '/auth/register', {
    email: `cloud${Date.now()}@example.com`,
    name: 'Cloud check',
    password: 'password123',
  })
).token
try {
  const health = await call('GET', '/health')
  check(health.storage === 'cloudinary', 'the server says it stores files in Cloudinary')

  // upload a short clip, as the editor does
  const clip = fs.readFileSync(path.resolve(import.meta.dirname, '../../../frontend/public/media/studio.mp4'))
  const pid = (await call('POST', '/projects', { title: 'Cloud check' })).project.id
  const up = await call('POST', `/projects/${pid}/uploads`, {
    fileName: 'studio.mp4',
    size: clip.length,
    partSize: Math.max(262144, clip.length),
  })
  const put = await fetch(`${BASE}/uploads/${up.uploadId}/parts/0`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
    body: clip,
  })
  if (!put.ok) throw new Error(`upload: ${put.status}`)
  await call('POST', `/uploads/${up.uploadId}/complete`)
  await waitFor('processing', async () => {
    const d = await call('GET', `/projects/${pid}`)
    if (d.project.status === 'failed') throw new Error(d.project.error)
    return d.project.status === 'ready' && d.index && !(await busy(pid)) ? d : null
  })
  const after1 = await stored(pid)
  const has = (re: RegExp) => after1.some(r => re.test(r.path))
  check(has(/\/original\.mp4$/), 'the upload was copied to Cloudinary')
  check(has(/\/proxy\.mp4$/) && has(/\/poster\.jpg$/), 'the preview copy and poster were copied too')

  // an export is copied before it shows as ready
  const r1 = (await call('POST', `/projects/${pid}/renders`, { targets: ['main'], resolution: '720' }))
    .renders[0].id
  const ready = await waitFor('export', async () => {
    const r = (await db.prepare('SELECT status, error FROM renders WHERE id = ?').get(r1)) as any
    if (r?.status === 'failed') throw new Error(r.error)
    return r?.status === 'ready' ? r : null
  })
  check(!!ready, 'the export finished')
  check(
    (await stored(pid)).some(r => r.path.includes(`/renders/${r1}/`)),
    'the export was copied to Cloudinary before it was marked ready',
  )

  // a restart on a host whose disk is wiped
  fs.rmSync(dirs.project(pid), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  check(!fs.existsSync(dirs.project(pid)), 'the project folder is gone from the disk')
  const proxy = await fetch(`${BASE}/projects/${pid}/media/proxy`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  check(proxy.ok && (await proxy.arrayBuffer()).byteLength > 1000, 'the editor still plays the preview copy')
  const file = await fetch(`${BASE}/renders/${r1}/file`, { headers: { Authorization: `Bearer ${token}` } })
  const bytes = file.ok ? (await file.arrayBuffer()).byteLength : 0
  check(bytes === Number(ready.size ?? bytes) && bytes > 1000, 'the export still downloads, whole')

  // a new export needs the original, which the job fetches back first
  const r2 = (await call('POST', `/projects/${pid}/renders`, { targets: ['main'], resolution: '720' }))
    .renders[0].id
  const again = await waitFor('second export', async () => {
    const r = (await db.prepare('SELECT status, error FROM renders WHERE id = ?').get(r2)) as any
    if (r?.status === 'failed') throw new Error(r.error)
    return r?.status === 'ready' ? r : null
  })
  check(
    !!again && fs.existsSync(path.join(dirs.project(pid), 'original.mp4')),
    'a new export works after the wipe',
  )

  // deleting the project deletes its copies
  await call('DELETE', `/projects/${pid}`)
  check((await stored(pid)).length === 0, 'deleting the project removed its copies from Cloudinary')
  if (fake) check(fake.store.size === 0, 'nothing is left in the stand-in Cloudinary')
} catch (e) {
  console.error('  ✗', (e as Error).message)
  failed = true
} finally {
  await call('DELETE', '/me', { password: 'password123' }).catch(() => {})
  fake?.close()
  console.log(failed ? '\nCloudinary check FAILED' : '\nCloudinary check passed')
  setTimeout(async () => {
    await db.close().catch(() => {})
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      console.log(`(left the temporary folder ${tmp})`)
    }
    process.exit(failed ? 1 : 0)
  }, 300)
}

async function busy(pid: string) {
  return !!(await db
    .prepare(
      "SELECT 1 AS x FROM jobs WHERE project_id = ? AND status IN ('queued', 'claimed', 'running') LIMIT 1",
    )
    .get(pid))
}
