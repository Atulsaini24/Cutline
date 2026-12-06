// Two people on one project: sharing, edits from both merged in order, presence relayed, undo of your own only,
// and access ending when removed.  npx tsx src/dev/check-collab.ts
import WebSocket from 'ws'
import { cluster, sleep } from './cluster'
const c = cluster(8796)
const as = async (tok: string, method: string, url: string, body?: unknown) => {
  const r = await fetch(`http://localhost:8796/api${url}`, {
    method,
    headers: { Authorization: `Bearer ${tok}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const j = (await r.json().catch(() => null)) as any
  return { status: r.status, j }
}
const ok = (cond: unknown, msg: string) => {
  if (!cond) throw new Error(msg)
  console.log('  ✓', msg)
}
try {
  await c.web()
  c.worker('w')
  await sleep(1200)
  const reg = async (n: string) =>
    (
      await as('', 'POST', '/auth/register', {
        email: `${n}${Date.now()}@example.com`,
        name: n,
        password: 'password123',
      })
    ).j
  // Ana is the harness's own account (named Bench); she uploads a clip so there is something to cut
  const A = { token: c.token(), user: await c.me() },
    B = await reg('Ben')
  const p = { id: (await c.project(c.clip(20), 'Shared')).id }
  ok(p.id, `project ${p.id} uploaded and processed by Ana`)
  ok((await as(B.token, 'GET', `/projects/${p.id}`)).status === 404, 'Ben cannot open it before being added')
  ok(
    (await as(A.token, 'POST', `/projects/${p.id}/members`, { email: 'nobody@example.com' })).status === 404,
    'adding an unknown email is refused',
  )
  ok(
    (await as(A.token, 'POST', `/projects/${p.id}/members`, { email: B.user.email })).j.members.length === 2,
    'Ana adds Ben',
  )
  ok(
    (await as(B.token, 'GET', '/projects')).j.projects.some(
      (x: any) => x.id === p.id && x.shared?.owner === A.user.name,
    ),
    'it shows in Ben’s projects as shared by Ana',
  )
  ok((await as(B.token, 'DELETE', `/projects/${p.id}`)).status === 403, 'Ben cannot delete it')
  // presence: Ben's socket hears Ana's cursor
  const sock = (tok: string) =>
    new Promise<WebSocket>(res => {
      const w = new WebSocket(`ws://localhost:8796/ws?token=${tok}`)
      w.on('open', () => {
        w.send(JSON.stringify({ type: 'subscribe', projectId: p.id }))
        setTimeout(() => res(w), 300)
      })
    })
  const wa = await sock(A.token),
    wb = await sock(B.token)
  const heard: any[] = []
  wb.on('message', d => heard.push(JSON.parse(String(d))))
  wa.send(
    JSON.stringify({
      type: 'presence',
      projectId: p.id,
      client: 'a1',
      seq: 'main',
      t: 4200,
      playing: false,
      ai: { state: 'thinking', text: 'cut the fillers' },
    }),
  )
  await sleep(400)
  const pr = heard.find(m => m.type === 'presence')
  ok(
    pr?.user?.name === A.user.name && pr.t === 4200 && pr.ai?.state === 'thinking',
    'Ben sees Ana’s playhead at 4.2 s and that her AI is thinking',
  )
  // both edit from the same base: the second is merged after the first, not refused
  const head = (await as(A.token, 'GET', `/projects/${p.id}`)).j.head
  const cut = (s: number, label: string) => ({
    type: 'cut',
    author: 'user',
    runId: null,
    label,
    p: { s, e: s + 1000 },
  })
  const ra = await as(A.token, 'POST', `/projects/${p.id}/ops`, {
    baseHead: head,
    ops: [cut(2000, 'Ana cut')],
    rebase: true,
  })
  const rb = await as(B.token, 'POST', `/projects/${p.id}/ops`, {
    baseHead: head,
    ops: [cut(6000, 'Ben cut')],
    rebase: true,
  })
  ok(
    ra.status === 200 && rb.status === 200 && rb.j.head === head + 2,
    'two edits from the same base both land (merged, no conflict)',
  )
  const legacy = await as(A.token, 'POST', `/projects/${p.id}/ops`, {
    baseHead: head,
    ops: [cut(9000, 'stale')],
  })
  ok(
    legacy.status === 409,
    'without merging, a stale edit is still refused (single-user behaviour unchanged)',
  )
  await sleep(300)
  ok(
    heard.some(m => m.type === 'ops' && m.by?.name === A.user.name),
    'Ben is told Ana made an edit, by name',
  )
  const d = (await as(B.token, 'GET', `/projects/${p.id}`)).j
  ok(
    d.ops.find((o: any) => o.label === 'Ana cut')?.by === A.user.id &&
      d.ops.find((o: any) => o.label === 'Ben cut')?.by === B.user.id,
    'each edit records who made it',
  )
  // Ana undoes her own cut as a revert: Ben's stays
  const anaOp = d.ops.find((o: any) => o.label === 'Ana cut')
  ok(
    (
      await as(A.token, 'POST', `/projects/${p.id}/ops`, {
        baseHead: d.head,
        ops: [
          {
            type: 'revertOps',
            author: 'user',
            runId: null,
            label: 'Took back: Ana cut',
            p: { ids: [anaOp.id] },
          },
        ],
        rebase: true,
      })
    ).status === 200,
    'Ana takes back her cut',
  )
  // removal ends access
  ok(
    (await as(A.token, 'DELETE', `/projects/${p.id}/members/${B.user.id}`)).j.members.length === 1,
    'Ana removes Ben',
  )
  ok((await as(B.token, 'GET', `/projects/${p.id}`)).status === 404, 'Ben can no longer open it')
  wa.close()
  wb.close()
  console.log('PASS')
} catch (e) {
  console.error('FAIL', e)
  process.exitCode = 1
} finally {
  c.stop()
}
