/* Cloudinary as the lasting home of every project's files (set CLOUDINARY_URL; see DEPLOY.md).

   The server still works on its own disk, because ffmpeg needs local files. With Cloudinary on, that disk is only a
   working copy, so the server can run on a host whose disk is wiped on every restart:
   - copy up: after a job, an upload or a change, new and changed files in the project's folder are uploaded
     (pushProject). A finished export is uploaded before it is marked ready (pushFile).
   - copy down: a job first fetches any of its project's files the disk doesn't have (pullProject). Opening a project
     fetches its small files, and each file the editor asks for (the preview copy, a frame, an export) is fetched
     the first time it is needed (pullFile).
   A table, cloud_files, lists what is in Cloudinary: path, size and time, so nothing is uploaded twice.
   Files are stored as "authenticated" assets: they have no public address and are fetched with signed requests.
   Copying up never deletes. Files are removed from Cloudinary only when they are deleted on purpose: a project, an
   export, a montage clip (forget, forgetProject). */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { config } from './config'
import { db, now } from './db'
import { dirs } from './storage'

const C = config.cloudinary
export const cloudOn = !!C

export interface CloudRow {
  path: string
  project_id: string
  rtype: 'video' | 'image' | 'raw'
  public_id: string
  format: string
  size: number
  mtime: number
  error: string | null
}

const VIDEO = /\.(mp4|mov|m4v|mkv|webm|avi|mts|m2ts|mpe?g|wmv|flv|3gp|mp3|m4a|aac|wav|flac|ogg|oga|opus)$/i
const IMAGE = /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i
const rtypeOf = (f: string): CloudRow['rtype'] => (VIDEO.test(f) ? 'video' : IMAGE.test(f) ? 'image' : 'raw')
/** Free-plan size limits per file. Bigger files stay on the server's disk only, with a warning. */
const LIMIT = { video: 100 * 1024 ** 2, image: 10 * 1024 ** 2, raw: 10 * 1024 ** 2 }
/** the storage-relative path, with forward slashes: the key in cloud_files */
export const keyOf = (abs: string) => path.relative(config.storageDir, abs).split(path.sep).join('/')
const absOf = (key: string) => path.join(config.storageDir, ...key.split('/'))
/** Images and videos have no extension in their public id, so it is folded into the name: proxy.mp4 -> proxy_mp4 */
const publicIdOf = (key: string, rtype: CloudRow['rtype']) =>
  `${C!.folder}/${rtype === 'raw' ? key : key.replace(/\.([^./]+)$/, '_$1')}`

/** Files never copied up: exports (copied on their own when ready), and scratch files of running jobs. */
const SKIP = /^renders\/|(^|\/)(look|style-frames)\/|\.part(-|$)|\.upload$|\.join\.mp4$|\.tmp$|(^|\/)\./

/* ---------- the Cloudinary API ---------- */
const sign = (params: Record<string, string | number>) => {
  const s = Object.keys(params)
    .filter(k => params[k] !== '' && params[k] !== undefined)
    .sort()
    .map(k => `${k}=${params[k]}`)
    .join('&')
  return crypto
    .createHash('sha1')
    .update(s + C!.secret)
    .digest('hex')
}
const ts = () => Math.floor(Date.now() / 1000)
const fail = async (r: Response, what: string) => {
  const j = (await r.json().catch(() => null)) as any
  return new Error(`Cloudinary ${what}: ${r.status} ${j?.error?.message ?? r.statusText}`)
}

/** Upload a file, in 20 MB pieces when it is bigger than that. Returns Cloudinary's public id and format. */
async function upload(abs: string, rtype: CloudRow['rtype'], publicId: string, size: number) {
  const chunk = Number(process.env.CLOUDINARY_CHUNK_BYTES) || 20 * 1024 ** 2
  const params = { overwrite: 'true', public_id: publicId, timestamp: ts(), type: 'authenticated' }
  const signature = sign(params)
  const uid = crypto.randomUUID()
  const fd = fs.openSync(abs, 'r')
  try {
    for (let start = 0; ; start += chunk) {
      const end = Math.min(size, start + chunk)
      const buf = Buffer.alloc(end - start)
      fs.readSync(fd, buf, 0, buf.length, start)
      const form = new FormData()
      for (const [k, v] of Object.entries(params)) form.append(k, String(v))
      form.append('api_key', C!.key)
      form.append('signature', signature)
      form.append('file', new Blob([buf]), path.basename(abs))
      const headers: Record<string, string> =
        size > chunk
          ? { 'X-Unique-Upload-Id': uid, 'Content-Range': `bytes ${start}-${end - 1}/${size}` }
          : {}
      const r = await fetch(`${C!.api}/${rtype}/upload`, { method: 'POST', body: form, headers })
      if (!r.ok) throw await fail(r, 'upload')
      const j = (await r.json()) as any
      if (end >= size) return { publicId: String(j.public_id ?? publicId), format: String(j.format ?? '') }
    }
  } finally {
    fs.closeSync(fd)
  }
}

/** A signed, short-lived address that downloads the stored file as it was uploaded. */
function downloadUrl(row: Pick<CloudRow, 'rtype' | 'public_id' | 'format'>) {
  const t = ts()
  const params: Record<string, string | number> = {
    expires_at: t + 3600,
    format: row.format,
    public_id: row.public_id,
    timestamp: t,
    type: 'authenticated',
  }
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== '') q.set(k, String(v))
  q.set('signature', sign(params))
  q.set('api_key', C!.key)
  return `${C!.api}/${row.rtype}/download?${q}`
}

async function download(row: CloudRow, abs: string) {
  const r = await fetch(downloadUrl(row))
  if (!r.ok || !r.body) throw await fail(r, 'download')
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  const tmp = `${abs}.part-${crypto.randomBytes(4).toString('hex')}`
  try {
    await pipeline(Readable.fromWeb(r.body as any), fs.createWriteStream(tmp))
    fs.renameSync(tmp, abs)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
  // the same time as when it was copied up, so the next copy-up sees it unchanged
  fs.utimesSync(abs, new Date(), new Date(row.mtime))
  const got = fs.statSync(abs).size
  if (got !== row.size) console.warn(`[cloud] ${row.path}: expected ${row.size} bytes, got ${got}`)
}

/** Delete stored files, up to 100 per request (Admin API, basic auth). */
async function destroy(rows: Pick<CloudRow, 'rtype' | 'public_id'>[]) {
  const auth = 'Basic ' + Buffer.from(`${C!.key}:${C!.secret}`).toString('base64')
  for (const rtype of ['video', 'image', 'raw'] as const) {
    const ids = rows.filter(r => r.rtype === rtype).map(r => r.public_id)
    for (let i = 0; i < ids.length; i += 100) {
      const body = new URLSearchParams()
      for (const x of ids.slice(i, i + 100)) body.append('public_ids[]', x)
      const r = await fetch(`${C!.api}/resources/${rtype}/authenticated`, {
        method: 'DELETE',
        headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      })
      if (!r.ok) throw await fail(r, 'delete')
    }
  }
}

/* ---------- the list of stored files ---------- */
const rowsFor = async (pid: string) =>
  (await db.prepare('SELECT * FROM cloud_files WHERE project_id = ?').all(pid)) as CloudRow[]
const rowFor = async (key: string) =>
  (await db.prepare('SELECT * FROM cloud_files WHERE path = ?').get(key)) as CloudRow | undefined
async function save(row: CloudRow) {
  await db
    .prepare(
      `INSERT INTO cloud_files (path, project_id, rtype, public_id, format, size, mtime, error, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (path) DO UPDATE SET project_id = excluded.project_id, rtype = excluded.rtype,
         public_id = excluded.public_id, format = excluded.format, size = excluded.size, mtime = excluded.mtime,
         error = excluded.error, updated_at = excluded.updated_at`,
    )
    .run(
      row.path,
      row.project_id,
      row.rtype,
      row.public_id,
      row.format,
      row.size,
      row.mtime,
      row.error,
      now(),
    )
}

/** One copy-up or copy-down at a time per project, so they never see each other's half-written files. */
const locks = new Map<string, Promise<unknown>>()
function locked<T>(pid: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(pid) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(fn)
  locks.set(pid, next)
  void next.finally(() => locks.get(pid) === next && locks.delete(pid)).catch(() => {})
  return next
}
/** Run fn over items, n at a time. */
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++])
    }),
  )
}
function walk(dir: string, out: string[] = []) {
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name)
    if (e.isDirectory()) walk(f, out)
    else if (e.isFile()) out.push(f)
  }
  return out
}

async function putFile(abs: string, pid: string, st: fs.Stats) {
  const key = keyOf(abs)
  let rtype = rtypeOf(abs)
  const base: CloudRow = {
    path: key,
    project_id: pid,
    rtype,
    public_id: publicIdOf(key, rtype),
    format: '',
    size: st.size,
    mtime: Math.floor(st.mtimeMs),
    error: null,
  }
  if (st.size > LIMIT[rtype]) {
    const error = `over the ${Math.round(LIMIT[rtype] / 1024 ** 2)} MB limit for one file`
    console.warn(`[cloud] ${key} not copied up: ${error}`)
    return save({ ...base, error })
  }
  try {
    let up
    try {
      up = await upload(abs, rtype, base.public_id, st.size)
    } catch (e) {
      // a file Cloudinary can't read as a picture or video is kept as a plain file instead
      if (rtype === 'raw' || st.size > LIMIT.raw || !/40\d/.test((e as Error).message)) throw e
      rtype = 'raw'
      base.public_id = publicIdOf(key, 'raw')
      up = await upload(abs, 'raw', base.public_id, st.size)
    }
    await save({ ...base, rtype, public_id: up.publicId, format: rtype === 'raw' ? '' : up.format })
  } catch (e) {
    console.warn(`[cloud] ${key} not copied up: ${(e as Error).message}`)
    // remembered with its size and time, so it isn't tried again until the file changes
    await save({ ...base, error: (e as Error).message.slice(0, 300) })
  }
}

/* ---------- what the rest of the server calls ---------- */

/** Copy up the project's new and changed files (not exports). */
export function pushProject(pid: string) {
  if (!cloudOn) return Promise.resolve(0)
  return locked(pid, async () => {
    const root = dirs.project(pid)
    const known = new Map((await rowsFor(pid)).map(r => [r.path, r]))
    const todo: [string, fs.Stats][] = []
    for (const abs of walk(root)) {
      if (SKIP.test(path.relative(root, abs).split(path.sep).join('/'))) continue
      const st = fs.statSync(abs)
      const r = known.get(keyOf(abs))
      if (r && r.size === st.size && r.mtime === Math.floor(st.mtimeMs)) continue
      todo.push([abs, st])
    }
    await pool(todo, 3, ([abs, st]) => putFile(abs, pid, st))
    return todo.length
  })
}

/** Copy up one file now (a finished export). */
export async function pushFile(abs: string, pid: string) {
  if (!cloudOn || !fs.existsSync(abs)) return
  await locked(pid, () => putFile(abs, pid, fs.statSync(abs)))
}

/** Fetch the project's files this disk doesn't have. small: only files up to 1 MB (settings, thumbnails),
 *  skipping the frames, which are fetched one by one when they are shown. */
export function pullProject(pid: string, opts: { small?: boolean } = {}) {
  if (!cloudOn) return Promise.resolve(0)
  return locked(pid, async () => {
    const rows = (await rowsFor(pid)).filter(
      r =>
        !r.error &&
        !r.path.includes('/renders/') &&
        (!opts.small || (r.size <= 1024 ** 2 && !r.path.includes('/frames/'))) &&
        !fs.existsSync(absOf(r.path)),
    )
    await pool(rows, 3, r => download(r, absOf(r.path)))
    if (rows.length) console.log(`[cloud] fetched ${rows.length} file(s) of ${pid}`)
    return rows.length
  })
}

/** Opening a project: its small files once per server run (the big ones are fetched when they are used). */
const opened = new Map<string, Promise<unknown>>()
export function pullOnOpen(pid: string) {
  if (!cloudOn) return Promise.resolve()
  let p = opened.get(pid)
  if (!p) {
    p = pullProject(pid, { small: true }).catch(e => {
      opened.delete(pid)
      console.warn(`[cloud] couldn't fetch ${pid}: ${(e as Error).message}`)
    })
    opened.set(pid, p)
  }
  return p
}

/** Make sure a file is on this disk, fetching it if it is stored. Returns whether it is there. */
const fetching = new Map<string, Promise<boolean>>()
export async function pullFile(abs: string | null | undefined): Promise<boolean> {
  if (!abs) return false
  if (fs.existsSync(abs)) return true
  if (!cloudOn) return false
  const key = keyOf(abs)
  let p = fetching.get(key)
  if (!p) {
    p = (async () => {
      const r = await rowFor(key)
      if (!r || r.error) return false
      await download(r, abs)
      return true
    })()
      .catch(e => {
        console.warn(`[cloud] couldn't fetch ${key}: ${(e as Error).message}`)
        return false
      })
      .finally(() => fetching.delete(key))
    fetching.set(key, p)
  }
  return p
}

/** A file or folder deleted on purpose: remove its stored copies too. */
export async function forget(abs: string) {
  if (!cloudOn) return
  const key = keyOf(abs)
  const rows = (await db
    .prepare('SELECT * FROM cloud_files WHERE path = ? OR path LIKE ?')
    .all(key, key + '/%')) as CloudRow[]
  if (!rows.length) return
  await destroy(rows.filter(r => !r.error))
  for (const r of rows) await db.prepare('DELETE FROM cloud_files WHERE path = ?').run(r.path)
}
/** Same as forget, without waiting and without failing the request it came from. */
export const forgetLater = (abs: string) =>
  void forget(abs).catch(e => console.warn(`[cloud] couldn't delete ${keyOf(abs)}: ${(e as Error).message}`))

/** A deleted project: remove everything stored for it. */
export async function forgetProject(pid: string) {
  if (!cloudOn) return
  const rows = await rowsFor(pid)
  await destroy(rows.filter(r => !r.error))
  await db.prepare('DELETE FROM cloud_files WHERE project_id = ?').run(pid)
}

/** After a change made outside a job (an upload, a removed clip), copy up a few seconds later. A running job
 *  copies up when it finishes, so then this waits for that. */
const timers = new Map<string, NodeJS.Timeout>()
export function pushSoon(pid: string) {
  if (!cloudOn) return
  clearTimeout(timers.get(pid))
  timers.set(
    pid,
    setTimeout(() => {
      timers.delete(pid)
      void (async () => {
        const busy = await db
          .prepare(
            "SELECT 1 AS x FROM jobs WHERE project_id = ? AND status IN ('claimed', 'running') LIMIT 1",
          )
          .get(pid)
        if (!busy) await pushProject(pid)
      })().catch(e => console.warn(`[cloud] copy-up of ${pid} failed: ${(e as Error).message}`))
    }, 3000).unref(),
  )
}

/** For the status page and the health check. */
export async function cloudSummary() {
  if (!cloudOn) return { on: false as const }
  const r = (await db
    .prepare(
      'SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN error IS NULL THEN size ELSE 0 END), 0) AS bytes, SUM(CASE WHEN error IS NULL THEN 0 ELSE 1 END) AS failed FROM cloud_files',
    )
    .get()) as any
  return {
    on: true as const,
    cloud: C!.cloud,
    files: Number(r?.n ?? 0),
    bytes: Number(r?.bytes ?? 0),
    notStored: Number(r?.failed ?? 0),
  }
}
