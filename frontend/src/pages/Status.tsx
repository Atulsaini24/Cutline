/* System status: the workers working the job queue, how deep the queue is, and how long each kind of job
   takes (p50 / p95 over the last day). Refreshes every few seconds. */
import { useEffect, useState } from 'react'
import { Activity, Cpu, RefreshCw, Server } from 'lucide-react'
import clsx from 'clsx'
import { useSession } from '../lib/session'
import { req } from '../lib/api'
import { AppShell } from '../components/site'
import { Button } from '../components/ui'

interface Worker {
  id: string
  host: string
  pid: number
  role: string
  concurrency: number
  running: number
  done: number
  failed: number
  alive: boolean
  seenAgo: number
  upFor: number
  self: boolean
}
interface TypeRow {
  type: string
  queued: number
  running: number
  done: number
  failed: number
  canceled: number
  retried: number
  p50: number | null
  p95: number | null
  waitP95: number | null
}
interface Status {
  at: number
  workers: Worker[]
  types: TypeRow[]
  queued: number
  running: number
  yourFailures: { type: string; error: string; at: number }[]
  runJobs: boolean
  cpu?: { host: string; cores: number; slots: number; threads: number; fixed: boolean }
}

const dur = (ms: number | null) =>
  ms == null
    ? '—'
    : ms < 1000
      ? `${ms} ms`
      : ms < 60000
        ? `${(ms / 1000).toFixed(1)} s`
        : `${Math.floor(ms / 60000)} m ${Math.round(ms / 1000) % 60} s`
const ago = (ms: number) =>
  ms < 60000
    ? `${Math.round(ms / 1000)} s`
    : ms < 3600000
      ? `${Math.round(ms / 60000)} min`
      : `${(ms / 3600000).toFixed(1)} h`
const NAMES: Record<string, string> = {
  ingest: 'Processing uploads',
  vision: 'Looking at frames',
  render: 'Rendering exports',
  style: 'Measuring style references',
}

export default function StatusPage() {
  const online = useSession(s => s.mode) === 'online'
  const [s, setS] = useState<Status | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = () =>
    req('GET', '/ops/status')
      .then(d => {
        setS(d)
        setErr(null)
      })
      .catch(e => setErr((e as Error).message))
  useEffect(() => {
    if (!online) return
    void load()
    const t = setInterval(load, 3000)
    return () => clearInterval(t)
  }, [online])

  return (
    <AppShell
      title="System status"
      actions={
        <Button size="sm" variant="secondary" onClick={() => void load()}>
          <RefreshCw size={14} />
          Refresh
        </Button>
      }
    >
      <h1 className="text-[26px] font-semibold tracking-tight">System status</h1>
      <p className="text-fog-400 text-[14px] mt-1 max-w-[640px]">
        The workers processing uploads, frame analysis and renders. Any number can run against the same
        database: a job is claimed by exactly one, and if a worker dies its jobs go back in the queue within
        about 20 seconds. Renders resume from their finished segments.
      </p>
      {!online && (
        <p className="mt-6 text-fog-400 text-[14px]">
          Sign in to a running server to see its workers. The demo mode has none.
        </p>
      )}
      {err && <p className="mt-6 text-coral-500 text-[13px]">{err}</p>}
      {s && (
        <>
          <div className="mt-6 grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              ['Workers alive', s.workers.filter(w => w.alive).length],
              ['Jobs waiting', s.queued],
              ['Jobs running', s.running],
              ['Done today', s.types.reduce((a, t) => a + t.done, 0)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl border border-ink-700 bg-ink-850 p-4">
                <p className="text-[12px] text-fog-500">{k}</p>
                <p className="font-mono text-[26px] tabular-nums mt-0.5">{v}</p>
              </div>
            ))}
          </div>
          {!s.runJobs && (
            <p className="mt-3 text-[12.5px] text-fog-400">
              This web server does not work jobs itself (RUN_JOBS=false); everything runs on separate workers.
            </p>
          )}
          {s.cpu && (
            <p className="mt-3 text-[12.5px] text-fog-400 max-w-[720px]">
              CPU on this machine: <span className="text-fog-200">{s.cpu.cores} cores</span>, shared between
              up to {s.cpu.slots} encodes at once, so each ffmpeg uses{' '}
              <span className="text-fog-200">
                {s.cpu.threads} thread{s.cpu.threads > 1 ? 's' : ''}
              </span>
              {s.cpu.fixed ? ' (set by FFMPEG_THREADS)' : ''}. That keeps workers on one machine from fighting
              over the processor, but they still share it: for more speed, run workers on more machines.
            </p>
          )}

          <h2 className="mt-8 mb-2 text-[15px] font-semibold flex items-center gap-2">
            <Server size={15} className="text-fog-400" />
            Workers
          </h2>
          <div className="overflow-x-auto rounded-xl border border-ink-700">
            <table className="w-full text-[13px]">
              <thead className="text-fog-500 text-left">
                <tr className="border-b border-ink-700">
                  {['', 'Worker', 'Role', 'Running', 'Done', 'Failed', 'Up for', 'Last seen'].map(h => (
                    <th key={h} className="px-3 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.workers.map(w => (
                  <tr key={w.id} className="border-b border-ink-800 last:border-0">
                    <td className="px-3 py-2">
                      <span
                        className={clsx(
                          'inline-block w-2 h-2 rounded-full',
                          w.alive ? 'bg-jade-400' : 'bg-coral-500',
                        )}
                        title={w.alive ? 'Alive' : 'Not responding'}
                      />
                    </td>
                    <td className="px-3 py-2 font-mono text-[12px] text-fog-300">
                      {w.host}:{w.pid}
                      {w.self && <span className="ml-1.5 text-fog-500 font-sans">(this server)</span>}
                    </td>
                    <td className="px-3 py-2 text-fog-400">{w.role === 'web' ? 'Web + jobs' : 'Worker'}</td>
                    <td className="px-3 py-2 font-mono tabular-nums">
                      {w.running}/{w.concurrency}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums">{w.done}</td>
                    <td className="px-3 py-2 font-mono tabular-nums">{w.failed}</td>
                    <td className="px-3 py-2 text-fog-400">{ago(w.upFor)}</td>
                    <td className={clsx('px-3 py-2', w.alive ? 'text-fog-400' : 'text-coral-500')}>
                      {ago(w.seenAgo)} ago
                    </td>
                  </tr>
                ))}
                {!s.workers.length && (
                  <tr>
                    <td colSpan={8} className="px-3 py-4 text-fog-400">
                      No workers are running. Start one with <code className="font-mono">npm run worker</code>{' '}
                      in backend/.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <h2 className="mt-8 mb-2 text-[15px] font-semibold flex items-center gap-2">
            <Activity size={15} className="text-fog-400" />
            Jobs, last 24 hours
          </h2>
          <div className="overflow-x-auto rounded-xl border border-ink-700">
            <table className="w-full text-[13px]">
              <thead className="text-fog-500 text-left">
                <tr className="border-b border-ink-700">
                  {[
                    'Job',
                    'Waiting',
                    'Running',
                    'Done',
                    'Failed',
                    'Retried',
                    'Median',
                    'p95',
                    'Wait p95',
                  ].map(h => (
                    <th key={h} className="px-3 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.types.map(t => (
                  <tr key={t.type} className="border-b border-ink-800 last:border-0">
                    <td className="px-3 py-2">{NAMES[t.type] ?? t.type}</td>
                    {[t.queued, t.running, t.done, t.failed, t.retried].map((v, i) => (
                      <td
                        key={i}
                        className={clsx(
                          'px-3 py-2 font-mono tabular-nums',
                          i === 3 && v > 0 && 'text-coral-500',
                        )}
                      >
                        {v}
                      </td>
                    ))}
                    <td className="px-3 py-2 font-mono tabular-nums">{dur(t.p50)}</td>
                    <td className="px-3 py-2 font-mono tabular-nums">{dur(t.p95)}</td>
                    <td className="px-3 py-2 font-mono tabular-nums text-fog-400">{dur(t.waitP95)}</td>
                  </tr>
                ))}
                {!s.types.length && (
                  <tr>
                    <td colSpan={9} className="px-3 py-4 text-fog-400">
                      No jobs in the last day.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {s.yourFailures.length > 0 && (
            <>
              <h2 className="mt-8 mb-2 text-[15px] font-semibold flex items-center gap-2">
                <Cpu size={15} className="text-fog-400" />
                Your recent failures
              </h2>
              <ul className="grid gap-1.5">
                {s.yourFailures.map((f, i) => (
                  <li key={i} className="rounded-lg border border-ink-700 px-3 py-2 text-[13px]">
                    <span className="text-fog-300">{NAMES[f.type] ?? f.type}</span>{' '}
                    <span className="text-fog-500">· {ago(s.at - f.at)} ago</span>
                    <p className="text-fog-400 text-[12.5px]">{f.error}</p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </AppShell>
  )
}
