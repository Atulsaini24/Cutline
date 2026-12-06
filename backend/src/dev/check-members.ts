/* End-to-end: removing someone from a shared project takes effect at once. Two accounts, two live sockets:
   after removal the removed person is told, their cursor leaves the owner's screen, and anything they still
   send is no longer passed on. Run against a running server: npx tsx src/dev/check-members.ts */
import WebSocket from 'ws'

const BASE = process.env.API ?? 'http://localhost:8787/api'
const WS = BASE.replace(/^http/, 'ws').replace(/\/api$/, '') + '/ws'
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`)
  if (!ok) process.exitCode = 1
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
async function call(token: string, method: string, url: string, body?: unknown) {
  const r = await fetch(BASE + url, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const j = (await r.json().catch(() => null)) as any
  if (!r.ok) throw new Error(`${url}: ${r.status} ${j?.error}`)
  return j
}
function socket(token: string, pid: string) {
  const ws = new WebSocket(`${WS}?token=${encodeURIComponent(token)}`)
  const got: any[] = []
  ws.on('message', b => got.push(JSON.parse(String(b))))
  return new Promise<{ ws: WebSocket; got: any[] }>((res, rej) => {
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'subscribe', projectId: pid }))
      setTimeout(() => res({ ws, got }), 300)
    })
    ws.on('error', rej)
  })
}

const stamp = Date.now(),
  pw = 'password123'
const owner = (
  await call('', 'POST', '/auth/register', {
    email: `owner${stamp}@example.com`,
    name: 'Owner',
    password: pw,
  })
).token
const memberEmail = `member${stamp}@example.com`
const member = (
  await call('', 'POST', '/auth/register', { email: memberEmail, name: 'Member', password: pw })
).token
try {
  const pid = (await call(owner, 'POST', '/projects', { title: 'Shared check' })).project.id
  const added = await call(owner, 'POST', `/projects/${pid}/members`, { email: memberEmail })
  const memberId = added.members.find((m: any) => m.email === memberEmail)?.id
  check(!!memberId, 'member added')
  const o = await socket(owner, pid),
    m = await socket(member, pid)
  m.ws.send(JSON.stringify({ type: 'presence', projectId: pid, client: 'm1', t: 1000 }))
  await sleep(400)
  check(
    o.got.some(x => x.type === 'presence' && x.user.id === memberId),
    'the owner sees the member’s cursor',
  )
  await call(owner, 'DELETE', `/projects/${pid}/members/${memberId}`)
  await sleep(600)
  check(
    m.got.some(x => x.type === 'removed' && x.projectId === pid),
    'the removed member is told at once',
  )
  check(
    o.got.some(x => x.type === 'presence-leave' && x.user.id === memberId),
    'their cursor leaves the owner’s screen at once',
  )
  const before = o.got.filter(x => x.type === 'presence').length
  m.ws.send(JSON.stringify({ type: 'presence', projectId: pid, client: 'm1', t: 5000 }))
  await sleep(500)
  check(
    o.got.filter(x => x.type === 'presence').length === before,
    'what they send afterwards is not passed on',
  )
  const r = await fetch(`${BASE}/projects/${pid}`, { headers: { Authorization: `Bearer ${member}` } })
  check(r.status === 404 || r.status === 403, `the project is closed to them (${r.status})`)
  o.ws.close()
  m.ws.close()
} finally {
  for (const t of [owner, member])
    await call(t, 'DELETE', '/me', { password: pw }).catch(e => console.warn('cleanup:', e.message))
}
console.log(process.exitCode ? 'FAIL' : 'PASS')
