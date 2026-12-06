// Test harness for the job workers: a throwaway web server (RUN_JOBS=false) plus any number of worker
// processes, all on a fresh SQLite database in a temp folder. AI keys are blanked, so nothing leaves the machine.
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import ffmpegPath from 'ffmpeg-static'

const ROOT = path.resolve(import.meta.dirname, '../..')
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export function cluster(port = 8799) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-cluster-'))
  const env = {
    ...process.env,
    DATABASE_URL: '',
    STORAGE_DIR: dir,
    PORT: String(port),
    GEMINI_API_KEY: '',
    GROQ_API_KEY: '',
    OPENROUTER_API_KEY: '',
    PEXELS_API_KEY: '',
    STT_PROVIDER: 'none',
    NODE_ENV: 'development',
  }
  const procs: ChildProcess[] = []
  let stopping = false
  // node --import tsx runs in ONE process, so killing it really kills the worker (tsx's CLI would leave a child)
  const start = (file: string, extra: Record<string, string> = {}, tag = file) => {
    const p = spawn(process.execPath, ['--import', 'tsx', file], {
      cwd: ROOT,
      env: { ...env, ...extra },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const log = (b: Buffer) =>
      String(b)
        .split('\n')
        .filter(Boolean)
        .forEach(l => process.env.VERBOSE && console.log(`  [${tag}] ${l}`))
    p.stdout!.on('data', log)
    p.stderr!.on('data', (b: Buffer) =>
      String(b)
        .split('\n')
        .filter(Boolean)
        .forEach(l => console.log(`  [${tag}!] ${l}`)),
    )
    p.on('exit', (code, sig) => {
      if (!stopping) console.log(`  [${tag}] exited (${code ?? sig})`)
    })
    procs.push(p)
    return p
  }
  const BASE = `http://localhost:${port}/api`
  let token = ''
  const call = async (method: string, url: string, body?: unknown, raw?: Buffer) => {
    const res = await fetch(BASE + url, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(raw
          ? { 'Content-Type': 'application/octet-stream' }
          : body
            ? { 'Content-Type': 'application/json' }
            : {}),
      },
      body: raw ?? (body ? JSON.stringify(body) : undefined),
    })
    const j = res.headers.get('content-type')?.includes('json') ? ((await res.json()) as any) : null
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${j?.error ?? ''}`)
    return j
  }
  return {
    dir,
    procs,
    call,
    token: () => token,
    me: async () => (await call('GET', '/me')).user,
    async web() {
      start('src/server.ts', { RUN_JOBS: 'false' }, 'web')
      for (let i = 0; i < 120; i++) {
        try {
          await fetch(BASE + '/health')
          break
        } catch {
          await sleep(250)
        }
      }
      token = (
        await call('POST', '/auth/register', {
          email: `bench${Date.now()}@example.com`,
          name: 'Bench',
          password: 'password123',
        })
      ).token
    },
    worker(tag: string, extra: Record<string, string> = {}) {
      return start('src/worker.ts', { JOB_CONCURRENCY: '1', ...extra }, tag)
    },
    db() {
      return new Database(path.join(dir, 'cutline.db'), { readonly: true })
    },
    /** a test clip: moving pattern plus a tone, so ingest and render do real work */
    clip(seconds: number) {
      const out = path.join(dir, `clip${seconds}.mp4`)
      execFileSync(ffmpegPath as any, [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        `testsrc2=s=1280x720:r=30:d=${seconds}`,
        '-f',
        'lavfi',
        '-i',
        `sine=f=220:d=${seconds}`,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-c:a',
        'aac',
        '-shortest',
        out,
      ])
      return out
    },
    async project(file: string, title: string) {
      const buf = fs.readFileSync(file)
      const proj = (await call('POST', '/projects', { title })).project
      const up = await call('POST', `/projects/${proj.id}/uploads`, {
        fileName: 'clip.mp4',
        size: buf.length,
        partSize: 8 << 20,
      })
      for (let n = 0; n < up.partsTotal; n++)
        await call(
          'PUT',
          `/uploads/${up.uploadId}/parts/${n}`,
          undefined,
          buf.subarray(n * (8 << 20), (n + 1) * (8 << 20)),
        )
      await call('POST', `/uploads/${up.uploadId}/complete`)
      const t0 = Date.now()
      for (;;) {
        if (Date.now() - t0 > 120_000) throw new Error('ingest took over 2 minutes')
        const p = (await call('GET', `/projects/${proj.id}`)).project
        if (p.status === 'ready') break
        if (p.status === 'failed') throw new Error(p.error)
        await sleep(200)
      }
      return { id: proj.id as string, ingestMs: Date.now() - t0 }
    },
    async render(pid: string) {
      return (await call('POST', `/projects/${pid}/renders`, { targets: ['main'], resolution: '720' }))
        .renders[0].id as string
    },
    async renders() {
      return (await call('GET', '/renders')).renders as any[]
    },
    stop() {
      stopping = true
      for (const p of procs) if (p.exitCode == null) p.kill()
      setTimeout(() => {
        try {
          fs.rmSync(dir, { recursive: true, force: true })
        } catch {
          /* a file still locked on Windows; it is in the temp folder */
        }
      }, 2500)
    },
  }
}
export const pct = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))]
}
