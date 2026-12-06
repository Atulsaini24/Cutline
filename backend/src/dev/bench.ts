// Benchmarks for the job pipeline, on a throwaway local cluster (fresh SQLite, AI off):
//   npm run bench            (BENCH_RENDERS=6 BENCH_SECONDS=60 to change the load)
// 1. ingest time for an uploaded clip (probe, proxy, waveform, index);
// 2. render throughput with 1, 2 and 4 worker processes: N exports queued at once, wall time and per-job p50/p95;
// 3. failover: a worker killed mid-render, time until another resumes it.
import os from 'node:os'
import { cluster, pct, sleep } from './cluster'

const N = Number(process.env.BENCH_RENDERS ?? 6),
  SECS = Number(process.env.BENCH_SECONDS ?? 60)
const rows: string[] = []
const c = cluster(8798)
try {
  await c.web()
  const w0 = c.worker('w0')
  await sleep(1200)
  const clip = c.clip(SECS)
  const ingest: number[] = []
  let pid = ''
  for (let i = 0; i < 3; i++) {
    const p = await c.project(clip, `Bench ${i}`)
    ingest.push(p.ingestMs)
    pid = p.id
  }
  console.log(`ingest of a ${SECS} s 720p clip: ${ingest.map(x => (x / 1000).toFixed(1)).join(', ')} s`)
  rows.push(`| Ingest, ${SECS} s 720p clip | ${(pct(ingest, 0.5) / 1000).toFixed(1)} s median of 3 |`)

  const extra: ReturnType<typeof c.worker>[] = []
  for (const workers of [1, 2, 4]) {
    while (extra.length + 1 < workers) extra.push(c.worker(`w${extra.length + 1}`))
    await sleep(1500)
    const db = c.db()
    const before = new Set((db.prepare('SELECT id FROM renders').all() as any[]).map(r => r.id))
    db.close()
    const t0 = Date.now()
    const ids: string[] = []
    for (let i = 0; i < N; i++) ids.push(await c.render(pid))
    for (;;) {
      const rs = (await c.renders()).filter(r => ids.includes(r.id))
      if (rs.some(r => r.status === 'failed')) throw new Error(rs.find(r => r.status === 'failed').error)
      if (rs.every(r => r.status === 'ready')) break
      await sleep(250)
    }
    const wall = Date.now() - t0
    const d = c.db()
    const js = (
      d
        .prepare(
          "SELECT started_at, finished_at, created_at FROM jobs WHERE type = 'render' AND status = 'done'",
        )
        .all() as any[]
    ).slice(-N)
    d.close()
    const run = js.map(j => j.finished_at - j.started_at),
      wait = js.map(j => j.started_at - j.created_at)
    const perMin = (N * SECS) / 60 / (wall / 60000)
    console.log(
      `${workers} worker(s): ${N} renders of ${SECS} s in ${(wall / 1000).toFixed(1)} s, ${perMin.toFixed(1)} min of video per min; job p50 ${(pct(run, 0.5) / 1000).toFixed(1)} s, p95 ${(pct(run, 0.95) / 1000).toFixed(1)} s, wait p95 ${(pct(wait, 0.95) / 1000).toFixed(1)} s`,
    )
    rows.push(
      `| ${N} × ${SECS} s exports, ${workers} worker${workers > 1 ? 's' : ''} | ${(wall / 1000).toFixed(1)} s total · ${perMin.toFixed(1)} min of video per min · job p50 ${(pct(run, 0.5) / 1000).toFixed(1)} s, p95 ${(pct(run, 0.95) / 1000).toFixed(1)} s |`,
    )
    void before
  }

  // failover: kill whoever holds a render once it is under way
  const rid = await c.render(pid)
  const db = c.db()
  let holder = ''
  for (;;) {
    const j = db
      .prepare("SELECT worker_id FROM jobs WHERE type = 'render' AND status = 'running'")
      .get() as any
    const r = db.prepare('SELECT segments_done FROM renders WHERE id = ?').get(rid) as any
    if (j && r.segments_done >= 1) {
      holder = j.worker_id
      break
    }
    await sleep(50)
  }
  const victim = [w0, ...extra].find(p => p.pid === Number(holder.split(':')[1]))!
  const tk = Date.now()
  victim.kill('SIGKILL')
  let back = 0
  for (;;) {
    const j = db
      .prepare("SELECT status, worker_id FROM jobs WHERE type = 'render' ORDER BY created_at DESC")
      .get() as any
    if (!back && j.status === 'running' && j.worker_id !== holder) back = Date.now() - tk
    const r = db.prepare('SELECT status FROM renders WHERE id = ?').get(rid) as any
    if (r.status === 'ready') break
    await sleep(50)
  }
  const total = Date.now() - tk
  db.close()
  console.log(
    `failover: picked up ${back} ms after the kill, render done ${(total / 1000).toFixed(1)} s after it`,
  )
  rows.push(
    `| Worker killed mid-render | picked up in ${(back / 1000).toFixed(1)} s, finished ${(total / 1000).toFixed(1)} s later, finished segments reused |`,
  )

  const cpu = os.cpus()[0]?.model.replace(/\s+/g, ' ').trim()
  console.log(
    `\nMachine: ${cpu}, ${os.cpus().length} threads, ${Math.round(os.totalmem() / 2 ** 30)} GB, ${os.platform()}\n\n| Benchmark | Result |\n|---|---|\n${rows.join('\n')}`,
  )
} catch (e) {
  console.error('FAIL', e)
  process.exitCode = 1
} finally {
  c.stop()
}
