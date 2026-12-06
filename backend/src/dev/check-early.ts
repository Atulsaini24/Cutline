// Check that a project can be opened (has an index) before processing finishes, and that edits made then survive.
//   npx tsx src/dev/check-early.ts
import fs from 'node:fs'
import { cluster, sleep } from './cluster'
const c = cluster(8797)
try {
  await c.web()
  c.worker('w')
  await sleep(1200)
  const clip = c.clip(120)
  const buf = fs.readFileSync(clip)
  const proj = (await c.call('POST', '/projects', { title: 'Early' })).project
  const up = await c.call('POST', `/projects/${proj.id}/uploads`, {
    fileName: 'a.mp4',
    size: buf.length,
    partSize: 8 << 20,
  })
  for (let n = 0; n < up.partsTotal; n++)
    await c.call(
      'PUT',
      `/uploads/${up.uploadId}/parts/${n}`,
      undefined,
      buf.subarray(n * (8 << 20), (n + 1) * (8 << 20)),
    )
  await c.call('POST', `/uploads/${up.uploadId}/complete`)
  const t0 = Date.now()
  let early = 0,
    edited = false
  for (;;) {
    const d = await c.call('GET', `/projects/${proj.id}`)
    if (d.index && !early) {
      early = Date.now() - t0
      console.log(
        `editable after ${early} ms (status ${d.project.status}, step ${d.project.job?.step}, partial ${JSON.stringify(d.index.partial)})`,
      )
    }
    if (d.index?.partial && !edited) {
      await c.call('POST', `/projects/${proj.id}/ops`, {
        baseHead: d.head,
        ops: [{ type: 'cut', author: 'user', runId: null, label: 'early cut', p: { s: 5000, e: 9000 } }],
      })
      edited = true
      console.log('cut made while processing')
    }
    if (d.project.status === 'ready') {
      console.log(
        `ready after ${Date.now() - t0} ms; partial now ${JSON.stringify(d.index.partial ?? null)}; ops ${d.ops.length}: ${d.ops.map((o: any) => o.label).join(', ')}`,
      )
      if (!early || d.index.partial || !d.ops.some((o: any) => o.label === 'early cut'))
        throw new Error('early editing did not work')
      break
    }
    if (d.project.status === 'failed') throw new Error(d.project.error)
    await sleep(150)
  }
  console.log('PASS')
} catch (e) {
  console.error('FAIL', e)
  process.exitCode = 1
} finally {
  c.stop()
}
