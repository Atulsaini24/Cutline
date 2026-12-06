// Kill a worker in the middle of a render and check another worker finishes it, reusing finished segments.
//   npx tsx src/dev/chaos.ts
import { cluster, sleep } from './cluster'

const c = cluster(8799)
try {
  await c.web()
  const a = c.worker('worker-a'),
    b = c.worker('worker-b')
  await sleep(1500)
  const clip = c.clip(90)
  const p = await c.project(clip, 'Chaos test')
  console.log(`ingest: ${p.ingestMs} ms`)
  const rid = await c.render(p.id)
  const db = c.db()
  // wait until the render is under way with at least two segments done, then kill whoever holds it
  let holder = ''
  for (;;) {
    const r = db
      .prepare('SELECT segments_done, segments_total, status FROM renders WHERE id = ?')
      .get(rid) as any
    const j = db
      .prepare("SELECT worker_id FROM jobs WHERE type = 'render' AND status = 'running'")
      .get() as any
    if (r.segments_done >= 2 && j) {
      holder = j.worker_id
      console.log(`render at ${r.segments_done}/${r.segments_total} segments on ${holder}`)
      break
    }
    if (r.status === 'ready')
      throw new Error('render finished before it could be interrupted; use a longer clip')
    await sleep(100)
  }
  const pid = Number(holder.split(':')[1])
  const victim = [a, b].find(x => x.pid === pid)!
  const tKill = Date.now()
  victim.kill('SIGKILL')
  console.log(`killed ${victim === a ? 'worker-a' : 'worker-b'} (pid ${pid})`)
  let picked = 0,
    resumed = ''
  for (;;) {
    const j = db
      .prepare("SELECT status, worker_id, attempts, error, step FROM jobs WHERE type = 'render'")
      .get() as any
    if (!picked && j.status === 'running' && j.worker_id !== holder) {
      picked = Date.now()
      console.log(`picked up by ${j.worker_id} after ${picked - tKill} ms (attempt ${j.attempts})`)
    }
    if (j.step?.startsWith('resuming') && !resumed) {
      resumed = j.step
      console.log(`  ${j.step}`)
    }
    const r = db
      .prepare('SELECT status, segments_done, segments_total, error FROM renders WHERE id = ?')
      .get(rid) as any
    if (r.status === 'ready') {
      console.log(
        `render ready ${Date.now() - tKill} ms after the kill, ${r.segments_done}/${r.segments_total} segments`,
      )
      break
    }
    if (r.status === 'failed') throw new Error(`render failed: ${r.error}`)
    if (Date.now() - tKill > 120_000) throw new Error('render did not recover within 2 minutes')
    await sleep(150)
  }
  const st = await c.call('GET', '/ops/status')
  console.log(
    'status:',
    st.workers.map((w: any) => `${w.role} ${w.pid} ${w.alive ? 'alive' : 'dead'} done=${w.done}`).join(', '),
  )
  db.close()
  if (!resumed) throw new Error('the second worker did not reuse the finished segments')
  console.log('PASS')
} catch (e) {
  console.error('FAIL', e)
  process.exitCode = 1
} finally {
  c.stop()
}
