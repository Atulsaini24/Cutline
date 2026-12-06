/* Operations: a request timer (slow requests are logged) and a /api/metrics endpoint in the Prometheus text
   format, so a hosted copy can be watched with any monitoring service. Set METRICS_TOKEN to require it as a
   bearer token; without it, metrics are only served to requests from this machine. */
import type { NextFunction, Request, Response } from 'express'
import { db, now } from './db'
import { cpuInfo } from './media/cpu'

const started = Date.now()
const routes = new Map<string, { n: number; errors: number; ms: number[] }>()
const keyOf = (req: Request) =>
  `${req.method} ${(req.route?.path as string | undefined) ?? req.path.replace(/\/[A-Za-z0-9_-]{10,}/g, '/:id')}`

export function timing(req: Request, res: Response, next: NextFunction) {
  const t0 = performance.now()
  res.on('finish', () => {
    const ms = performance.now() - t0
    const k = keyOf(req)
    const r = routes.get(k) ?? { n: 0, errors: 0, ms: [] }
    r.n++
    if (res.statusCode >= 500) r.errors++
    r.ms.push(ms)
    if (r.ms.length > 500) r.ms.splice(0, r.ms.length - 500)
    routes.set(k, r)
    if (ms > 2000 && !/\/file|\/media|\/parts|\/montage\/files|\/angles|\/style/.test(req.path))
      console.warn(`[slow] ${k} ${res.statusCode} ${Math.round(ms)} ms`)
  })
  next()
}
const q = (xs: number[], p: number) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))]
}

export async function metrics(req: Request, res: Response) {
  const token = process.env.METRICS_TOKEN
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')
  if (token ? req.headers.authorization !== `Bearer ${token}` : !local) {
    res.status(403).type('text/plain').send('Set METRICS_TOKEN and send it as a bearer token.\n')
    return
  }
  const out: string[] = []
  const g = (name: string, help: string, rows: [Record<string, string | number>, number][]) => {
    out.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`)
    for (const [l, v] of rows)
      out.push(
        `${name}${
          Object.keys(l).length
            ? `{${Object.entries(l)
                .map(([k, x]) => `${k}="${String(x).replace(/"/g, '')}"`)
                .join(',')}}`
            : ''
        } ${Number.isFinite(v) ? v : 0}`,
      )
  }
  const jobs = (await db
    .prepare(
      "SELECT type, status, COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'claimed', 'running') GROUP BY type, status",
    )
    .all()) as { type: string; status: string; n: number }[]
  const failed = (await db
    .prepare("SELECT type, COUNT(*) AS n FROM jobs WHERE status = 'failed' AND updated_at > ? GROUP BY type")
    .all(now() - 3600_000)) as { type: string; n: number }[]
  const workers = Number(
    ((await db.prepare('SELECT COUNT(*) AS n FROM workers WHERE heartbeat_at > ?').get(now() - 20000)) as any)
      ?.n ?? 0,
  )
  const mem = process.memoryUsage()
  const cpu = cpuInfo()
  g('cutline_up_seconds', 'Seconds since this process started.', [
    [{}, Math.round((Date.now() - started) / 1000)],
  ])
  g('cutline_memory_bytes', 'Memory used by this process.', [
    [{ kind: 'rss' }, mem.rss],
    [{ kind: 'heap' }, mem.heapUsed],
  ])
  g('cutline_workers_alive', 'Workers that reported in the last 20 seconds.', [[{}, workers]])
  g('cutline_cpu_cores', 'CPU cores on this machine.', [[{}, cpu.cores]])
  g('cutline_ffmpeg_threads', 'Threads each ffmpeg may use.', [[{}, cpu.threads]])
  g(
    'cutline_jobs',
    'Jobs waiting or running, by type and state.',
    jobs.map(j => [{ type: j.type, status: j.status }, Number(j.n)]),
  )
  g(
    'cutline_jobs_failed_last_hour',
    'Jobs that failed for good in the last hour.',
    failed.map(j => [{ type: j.type }, Number(j.n)]),
  )
  const rs = [...routes].sort((a, b) => b[1].n - a[1].n).slice(0, 60)
  g(
    'cutline_requests',
    'Requests served since start, by route.',
    rs.map(([k, r]) => [{ route: k }, r.n]),
  )
  g(
    'cutline_request_errors',
    'Requests that failed with a server error, by route.',
    rs.map(([k, r]) => [{ route: k }, r.errors]),
  )
  g(
    'cutline_request_ms_p95',
    '95th percentile response time over the last 500 requests, by route.',
    rs.map(([k, r]) => [{ route: k }, Math.round(q(r.ms, 0.95))]),
  )
  res.type('text/plain; version=0.0.4').send(out.join('\n') + '\n')
}
