// WebSocket hub: clients subscribe to a project and receive job progress, new ops and agent steps.
// Only the web process holds sockets. A separate worker process writes its events to the events table
// instead, and the web process relays them (polling a few times a second), so progress still streams live.
import { WebSocketServer, WebSocket } from 'ws'
import type { Server } from 'node:http'
import { verifyToken } from './auth'
import { db, now } from './db'

const rooms = new Map<string, Set<WebSocket>>()
const users = new Map<string, Set<WebSocket>>()
/** each socket's user and the projects it joined, so a removed member can be dropped at once */
const sockets = new WeakMap<WebSocket, { userId: string; joined: Set<string> }>()

let hub = false
export function attachRealtime(server: Server) {
  hub = true
  const wss = new WebSocketServer({ server, path: '/ws' })
  wss.on('connection', async (ws, req) => {
    const token = new URL(req.url ?? '', 'http://x').searchParams.get('token') ?? ''
    const user = await verifyToken(token)
    if (!user) {
      ws.close(4401, 'unauthorized')
      return
    }
    const mine = users.get(user.id) ?? new Set()
    mine.add(ws)
    users.set(user.id, mine)
    const joined = new Set<string>()
    let client = ''
    sockets.set(ws, { userId: user.id, joined })
    ws.on('message', async raw => {
      try {
        const m = JSON.parse(String(raw))
        if (m.type === 'subscribe' && typeof m.projectId === 'string') {
          const ok = await db
            .prepare(
              'SELECT 1 FROM projects p WHERE p.id = ? AND (p.user_id = ? OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = ?))',
            )
            .get(m.projectId, user.id, user.id)
          if (!ok) return
          const r = rooms.get(m.projectId) ?? new Set()
          r.add(ws)
          rooms.set(m.projectId, r)
          joined.add(m.projectId)
        }
        if (m.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }))
        // presence: where each person (and the AI working for them) is on the timeline, passed to everyone else
        if (m.type === 'presence' && typeof m.projectId === 'string' && joined.has(m.projectId)) {
          const num = (x: unknown) =>
            typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.round(x)) : null
          const ai =
            m.ai && typeof m.ai === 'object'
              ? {
                  state: String(m.ai.state ?? '').slice(0, 20),
                  text: String(m.ai.text ?? '').slice(0, 140),
                  t: num(m.ai.t),
                }
              : null
          client = String(m.client ?? '').slice(0, 40)
          const msg = JSON.stringify({
            type: 'presence',
            projectId: m.projectId,
            user: { id: user.id, name: user.name },
            client,
            t: num(m.t),
            seq: String(m.seq ?? 'main').slice(0, 40),
            sel: Array.isArray(m.sel) ? m.sel.slice(0, 2).map(num) : null,
            playing: !!m.playing,
            ai,
            at: Date.now(),
          })
          rooms.get(m.projectId)?.forEach(o => {
            if (o !== ws && o.readyState === WebSocket.OPEN) o.send(msg)
          })
        }
      } catch {
        /* ignore malformed */
      }
    })
    ws.on('close', () => {
      joined.forEach(p => {
        rooms.get(p)?.delete(ws)
        const bye = JSON.stringify({ type: 'presence-leave', projectId: p, user: { id: user.id }, client })
        rooms.get(p)?.forEach(o => {
          if (o.readyState === WebSocket.OPEN) o.send(bye)
        })
      })
      users.get(user.id)?.delete(ws)
    })
  })
}
const relay = (projectId: string | null, userId: string | null, event: Record<string, unknown>) =>
  void db
    .prepare('INSERT INTO events (project_id, user_id, body, at) VALUES (?, ?, ?, ?)')
    .run(projectId, userId, JSON.stringify(event), now())
    .catch(e => console.error('[realtime] relay failed:', e.message))

export function emit(projectId: string, event: Record<string, unknown>) {
  if (!hub) return relay(projectId, null, event)
  deliver(projectId, event)
}
function deliver(projectId: string, event: Record<string, unknown>) {
  const msg = JSON.stringify({ ...event, projectId })
  rooms.get(projectId)?.forEach(ws => {
    if (ws.readyState === WebSocket.OPEN) ws.send(msg)
  })
}
export function emitUser(userId: string, event: Record<string, unknown>) {
  if (!hub) return relay(null, userId, event)
  deliverUser(userId, event)
}
function deliverUser(userId: string, event: Record<string, unknown>) {
  const msg = JSON.stringify(event)
  users.get(userId)?.forEach(ws => {
    if (ws.readyState === WebSocket.OPEN) ws.send(msg)
  })
}

/** In the web process: pass on events written by worker processes. */
export async function startRelay() {
  let last = Number(
    (await db.prepare('SELECT MAX(seq) AS m FROM events').get<{ m: number | null }>())?.m ?? 0,
  )
  let busy = false,
    n = 0
  setInterval(() => {
    if (busy) return
    busy = true
    void (async () => {
      const rows = (await db
        .prepare('SELECT * FROM events WHERE seq > ? ORDER BY seq LIMIT 500')
        .all(last)) as { seq: number; project_id: string | null; user_id: string | null; body: string }[]
      for (const r of rows) {
        last = Math.max(last, Number(r.seq))
        const ev = JSON.parse(r.body)
        if (r.project_id && ev.type === '__evict') doEvict(r.project_id, ev.userId)
        else if (r.project_id) deliver(r.project_id, ev)
        else if (r.user_id) deliverUser(r.user_id, ev)
      }
      if (++n % 120 === 0) await db.prepare('DELETE FROM events WHERE at < ?').run(now() - 120_000)
    })()
      .catch(e => console.error('[realtime] relay poll failed:', e.message))
      .finally(() => {
        busy = false
      })
  }, 250).unref()
}

/** Someone was removed from a project: their open sockets stop receiving it (and can't send presence to it),
 *  they are told so their editor can close, and everyone else drops their cursor. Works across processes. */
export function evict(projectId: string, userId: string) {
  if (!hub) return relay(projectId, null, { type: '__evict', userId })
  doEvict(projectId, userId)
}
function doEvict(projectId: string, userId: string) {
  const room = rooms.get(projectId)
  if (!room) return
  for (const ws of [...room]) {
    const info = sockets.get(ws)
    if (info?.userId !== userId) continue
    room.delete(ws)
    info.joined.delete(projectId)
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'removed', projectId }))
  }
  const bye = JSON.stringify({ type: 'presence-leave', projectId, user: { id: userId }, all: true })
  room.forEach(o => {
    if (o.readyState === WebSocket.OPEN) o.send(bye)
  })
}
