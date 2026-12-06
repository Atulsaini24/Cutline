// Persistent job queue backed by the database (SQLite or Postgres). Jobs survive restarts, retry with
// exponential backoff, can be cancelled, and stream progress to subscribed clients.
// Any number of processes can work the queue (the web server, and \`npm run worker\` on the same or other
// machines sharing the database). A job is claimed with one atomic UPDATE, so two workers never run it.
// Each worker heartbeats every few seconds, for itself and for the jobs it holds; a job whose heartbeat goes
// stale (the worker crashed, was killed, or lost its machine) is put back in the queue for another worker.
import os from 'node:os'
import { setLocalJobs } from '../media/cpu'
import crypto from 'node:crypto'
import { db, id, isPostgres, json, now } from '../db'
import { config } from '../config'
import { emit } from '../realtime'
import { Cancelled } from '../media/ffmpeg'
import { cloudOn, pullProject, pushProject } from '../cloud'

export interface JobRow {
  id: string
  type: string
  project_id: string | null
  payload: string
  status: string
  attempts: number
  max_attempts: number
  progress: number
  step: string | null
  error: string | null
  result: string | null
}
export interface JobCtx {
  job: JobRow
  payload: any
  signal: AbortSignal
  progress: (p: number, step?: string) => void
}
type Handler = (ctx: JobCtx) => Promise<unknown>
const handlers = new Map<string, Handler>()
const controllers = new Map<string, AbortController>()
let running = 0
let ticking = false
let nDone = 0,
  nFailed = 0
let accepting = false
/** host:pid:random, so a restarted process can tell its own dead predecessors' jobs from live workers' jobs */
export const WORKER_ID = `${os.hostname()}:${process.pid}:${crypto.randomBytes(3).toString('hex')}`
const HEARTBEAT = 3000,
  STALE = 20000
/** jobs released on shutdown: their abort is not a cancel */
const released = new Set<string>()

export const register = (type: string, h: Handler) => handlers.set(type, h)
export async function enqueue(type: string, projectId: string | null, payload: object, maxAttempts = 3) {
  const jid = id('j_')
  await db
    .prepare(
      'INSERT INTO jobs (id, type, project_id, payload, max_attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(jid, type, projectId, JSON.stringify(payload), maxAttempts, now(), now())
  setImmediate(() => {
    void tick()
  })
  return jid
}
export const publicJob = (j: JobRow) => ({
  id: j.id,
  type: j.type,
  status: j.status,
  progress: j.progress,
  step: j.step,
  error: j.error,
  attempts: j.attempts,
  result: json(j.result, null),
  payload: json(j.payload, {}),
})
function broadcast(j: JobRow) {
  if (j.project_id) emit(j.project_id, { type: 'job', job: publicJob(j) })
}
const get = async (jid: string) =>
  (await db.prepare('SELECT * FROM jobs WHERE id = ?').get(jid)) as JobRow | undefined

/** Stop a job: queued jobs never start, running ones get their AbortSignal fired (FFmpeg is killed). */
export async function cancelJob(jid: string) {
  await db
    .prepare(
      "UPDATE jobs SET status = 'canceled', updated_at = ? WHERE id = ? AND status IN ('queued', 'claimed', 'running')",
    )
    .run(now(), jid)
  controllers.get(jid)?.abort()
}
/** Cancel every unfinished job of a type whose payload matches exactly. */
export async function cancelWhere(type: string, payload: object) {
  const rows = (await db
    .prepare(
      "SELECT id FROM jobs WHERE type = ? AND payload = ? AND status IN ('queued', 'claimed', 'running')",
    )
    .all(type, JSON.stringify(payload))) as { id: string }[]
  for (const r of rows) await cancelJob(r.id)
  return rows.length
}

async function runJob(j: JobRow) {
  running++
  const ctl = new AbortController()
  controllers.set(j.id, ctl)
  try {
    await db
      .prepare(
        "UPDATE jobs SET status = 'running', attempts = attempts + 1, error = NULL, worker_id = ?, heartbeat_at = ?, started_at = ?, finished_at = NULL, updated_at = ? WHERE id = ?",
      )
      .run(WORKER_ID, now(), now(), now(), j.id)
    const fresh0 = await get(j.id)
    if (fresh0) broadcast(fresh0)
    let last = 0
    const ctx: JobCtx = {
      job: j,
      payload: json(j.payload, {}),
      signal: ctl.signal,
      progress: (p, step) => {
        void (async () => {
          await db
            .prepare(
              "UPDATE jobs SET progress = ?, step = COALESCE(?, step), updated_at = ? WHERE id = ? AND status = 'running'",
            )
            .run(Math.max(0, Math.min(1, p)), step ?? null, now(), j.id)
          if (step || Date.now() - last > 200) {
            last = Date.now()
            const cur = await get(j.id)
            if (cur) broadcast(cur)
          }
        })().catch(() => {})
      },
    }
    try {
      const h = handlers.get(j.type)
      if (!h) throw new Error(`No handler for job type ${j.type}`)
      // with Cloudinary on, this disk may not have the project's files yet (see cloud.ts)
      if (cloudOn && j.project_id) {
        ctx.progress(0, 'getting the files')
        await pullProject(j.project_id)
      }
      const result = await h(ctx)
      if (ctl.signal.aborted) throw new Cancelled()
      if (cloudOn && j.project_id && j.type !== 'render') {
        ctx.progress(1, 'saving a copy')
        await pushProject(j.project_id).catch(e =>
          console.warn(`[cloud] copy-up after ${j.type} failed: ${(e as Error).message}`),
        )
      }
      await db
        .prepare(
          "UPDATE jobs SET status = 'done', progress = 1, result = ?, finished_at = ?, updated_at = ? WHERE id = ?",
        )
        .run(JSON.stringify(result ?? null), now(), now(), j.id)
      nDone++
    } catch (e) {
      if (released.has(j.id)) return // handed back to the queue on shutdown; another worker resumes it
      const cur = await get(j.id)
      if (e instanceof Cancelled || ctl.signal.aborted || cur?.status === 'canceled') {
        await db
          .prepare("UPDATE jobs SET status = 'canceled', finished_at = ?, updated_at = ? WHERE id = ?")
          .run(now(), now(), j.id)
        cancelHooks.forEach(f => f({ ...(cur ?? j), status: 'canceled' }))
        return
      }
      const msg = e instanceof Error ? e.message : String(e)
      console.error(`[job ${j.type} ${j.id}] attempt ${cur?.attempts ?? 1} failed:`, msg)
      if (cur && cur.attempts < cur.max_attempts)
        await db
          .prepare("UPDATE jobs SET status = 'queued', error = ?, run_after = ?, updated_at = ? WHERE id = ?")
          .run(msg, now() + 2000 * 2 ** cur.attempts, now(), j.id)
      else {
        await db
          .prepare(
            "UPDATE jobs SET status = 'failed', error = ?, finished_at = ?, updated_at = ? WHERE id = ?",
          )
          .run(msg, now(), now(), j.id)
        nFailed++
        const failed = await get(j.id)
        if (failed) failHooks.forEach(f => f(failed))
      }
    }
  } finally {
    running--
    controllers.delete(j.id)
    released.delete(j.id)
    const done = await get(j.id).catch(() => undefined)
    if (done) broadcast(done)
    setImmediate(() => {
      void tick()
    })
  }
}
const failHooks: ((j: JobRow) => void)[] = []
const cancelHooks: ((j: JobRow) => void)[] = []
export const onFinalFailure = (f: (j: JobRow) => void) => failHooks.push(f)
export const onCancel = (f: (j: JobRow) => void) => cancelHooks.push(f)

async function tick() {
  if (ticking || !accepting) return // one claimer at a time, so JOB_CONCURRENCY is never exceeded
  ticking = true
  try {
    const free = config.jobConcurrency - running
    if (free <= 0) return
    const rows = (await db
      .prepare(
        "SELECT * FROM jobs WHERE status = 'queued' AND run_after <= ? ORDER BY CASE type WHEN 'ingest' THEN 0 ELSE 1 END, created_at LIMIT ?",
      )
      .all(now(), free)) as JobRow[]
    for (const r of rows) {
      const res = await db
        .prepare(
          "UPDATE jobs SET status = 'claimed', worker_id = ?, heartbeat_at = ? WHERE id = ? AND status = 'queued'",
        )
        .run(WORKER_ID, now(), r.id)
      if (res.changes > 0) void runJob(r)
    }
  } catch (e) {
    console.error('[queue] tick failed:', (e as Error).message)
  } finally {
    ticking = false
  }
}
/** Put a job back in the queue (or fail it when out of attempts) after its worker disappeared. */
async function requeueLost(j: JobRow, why: string) {
  if (j.attempts >= j.max_attempts) {
    const res = await db
      .prepare(
        "UPDATE jobs SET status = 'failed', error = ?, finished_at = ?, updated_at = ? WHERE id = ? AND status IN ('claimed', 'running') AND worker_id IS NOT DISTINCT FROM ?",
      )
      .run(why, now(), now(), j.id, (j as any).worker_id ?? null)
    if (res.changes) {
      const f = await get(j.id)
      if (f) {
        failHooks.forEach(h => h(f))
        broadcast(f)
      }
    }
    return
  }
  const res = await db
    .prepare(
      "UPDATE jobs SET status = 'queued', run_after = 0, error = ?, worker_id = NULL, updated_at = ? WHERE id = ? AND status IN ('claimed', 'running') AND worker_id IS NOT DISTINCT FROM ?",
    )
    .run(why, now(), j.id, (j as any).worker_id ?? null)
  if (res.changes) {
    console.log(`[queue] ${why}: ${j.type} ${j.id} back in the queue`)
    const q = await get(j.id)
    if (q) broadcast(q)
  }
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Every few seconds: say this worker is alive, refresh the jobs it holds, notice jobs cancelled elsewhere,
 *  and reclaim jobs whose worker stopped heartbeating. */
async function heartbeat() {
  const t = now()
  const mine = [...controllers.keys()]
  await db
    .prepare('UPDATE workers SET heartbeat_at = ?, running = ?, done = ?, failed = ? WHERE id = ?')
    .run(t, running, nDone, nFailed, WORKER_ID)
  if (mine.length) {
    await db
      .prepare(`UPDATE jobs SET heartbeat_at = ? WHERE id IN (${mine.map(() => '?').join(',')})`)
      .run(t, ...mine)
    // a cancel from the web process (or another worker) only changes the row; the running worker sees it here
    const off = (await db
      .prepare(`SELECT id FROM jobs WHERE status = 'canceled' AND id IN (${mine.map(() => '?').join(',')})`)
      .all(...mine)) as { id: string }[]
    off.forEach(r => controllers.get(r.id)?.abort())
  }
  // jobs whose worker went quiet: on this machine a dead pid is certain at once, elsewhere wait for STALE
  const held = (await db
    .prepare("SELECT * FROM jobs WHERE status IN ('claimed', 'running')")
    .all()) as JobRow[]
  const host = os.hostname()
  for (const j of held) {
    const w = (j as any).worker_id as string | null
    if (w === WORKER_ID) continue
    const [h, pid] = (w ?? '').split(':')
    if (w && h === host && !alive(Number(pid))) await requeueLost(j, 'its worker exited')
    else if (Number((j as any).heartbeat_at ?? (j as any).updated_at ?? 0) < t - STALE)
      await requeueLost(j, 'worker stopped responding')
  }
  // threads per ffmpeg follow how many jobs the live workers on this machine may run together
  const local = (await db
    .prepare('SELECT concurrency FROM workers WHERE host = ? AND heartbeat_at > ?')
    .all(host, t - STALE)) as { concurrency: number }[]
  setLocalJobs(local.reduce((a, w) => a + Number(w.concurrency || 0), 0) || config.jobConcurrency)
  // workers on this machine whose process is gone are marked down straight away (the status page shows them)
  for (const w of (await db
    .prepare('SELECT id, pid FROM workers WHERE host = ? AND heartbeat_at > ?')
    .all(host, t - STALE)) as { id: string; pid: number }[])
    if (w.id !== WORKER_ID && !alive(Number(w.pid)))
      await db.prepare('UPDATE workers SET heartbeat_at = ? WHERE id = ?').run(t - STALE - 1, w.id)
  await db.prepare('DELETE FROM workers WHERE heartbeat_at < ?').run(t - 10 * 60_000)
}

/** Start working the queue. role 'web' is the API server (works jobs unless RUN_JOBS=false); 'worker' is a
 *  separate process that only works jobs. Either way, every process watches for jobs lost by dead workers. */
export async function startQueue(role: 'web' | 'worker' = 'web') {
  accepting = role === 'worker' || config.runJobs
  // jobs held by a process on this machine that no longer exists (a crash or a restart) go straight back;
  // jobs on other machines wait for their heartbeat to go stale instead
  const host = os.hostname()
  const held = (await db
    .prepare("SELECT * FROM jobs WHERE status IN ('claimed', 'running')")
    .all()) as JobRow[]
  for (const j of held) {
    const w = (j as any).worker_id as string | null
    if (!w) {
      await requeueLost(j, 'restarted')
      continue
    }
    const [h, pid] = w.split(':')
    if (h === host && !alive(Number(pid))) await requeueLost(j, 'its worker exited')
  }
  if (accepting)
    await db
      .prepare(
        'INSERT INTO workers (id, host, pid, role, concurrency, started_at, heartbeat_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(WORKER_ID, host, process.pid, role, config.jobConcurrency, now(), now())
  setInterval(() => {
    void heartbeat().catch(e => console.error('[queue] heartbeat failed:', (e as Error).message))
  }, HEARTBEAT).unref()
  setInterval(() => {
    void tick()
  }, 500) // keeps a worker process alive
  void tick()
}
/** Graceful stop: take no new jobs, hand running ones back to the queue so another worker resumes them
 *  (renders keep their finished segments), and remove this worker from the list. */
export async function stopQueue() {
  accepting = false
  const mine = [...controllers.keys()]
  for (const jid of mine) {
    released.add(jid)
    await db
      .prepare(
        "UPDATE jobs SET status = 'queued', run_after = 0, worker_id = NULL, attempts = MAX(attempts - 1, 0), error = NULL, updated_at = ? WHERE id = ? AND status IN ('claimed', 'running')".replace(
          'MAX(',
          isPostgres ? 'GREATEST(' : 'MAX(',
        ),
      )
      .run(now(), jid)
    controllers.get(jid)?.abort()
  }
  await db
    .prepare('DELETE FROM workers WHERE id = ?')
    .run(WORKER_ID)
    .catch(() => {})
  return mine.length
}
export const queueStats = () => ({
  running,
  concurrency: config.jobConcurrency,
  worker: WORKER_ID,
  accepting,
})
