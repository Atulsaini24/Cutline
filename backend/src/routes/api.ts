import express, { Router, type Response } from 'express'
import fs from 'node:fs'
import { cpuInfo } from '../media/cpu'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { checkPassword, createUser, requireUser, signToken, type AuthedRequest } from '../auth'
import { config, providerDetails, providers } from '../config'
import { db, id, isPostgres, json, now, type Asset, type ProjectRow } from '../db'
import { emit, evict } from '../realtime'
import { assembleParts, dirs, ensure, extraAudioFile, saveBody } from '../storage'
import { cloudOn, cloudSummary, forgetLater, forgetProject, pullFile, pullOnOpen, pushSoon } from '../cloud'
import { cancelJob, cancelWhere, enqueue, publicJob, queueStats, type JobRow } from '../jobs/queue'
import { styleFile } from '../jobs/style'
import { angleFile, anglesDir } from '../jobs/angle'
import {
  PHOTO_EXT,
  emptyMontage,
  montageFile,
  montageSummary,
  readMontage,
  thumbFile,
  writeMontage,
  type MontageFileRec,
} from '../jobs/montage'
import {
  DEFAULT_RENDER_OPTIONS,
  publicRender,
  update as updateRender,
  type RenderOptions,
  type RenderRow,
} from '../jobs/render'
import { commitOps, loadOps, OpError } from '../ops'
import { planEdit, type Turn } from '../ai/agent'
import { visionOn } from '../ai/vision'
import { chatJSON, pingLlm } from '../ai/llm'
import { translateLines } from '../ai/translate'
import { ttsOn, VOICES } from '../ai/tts'
import { localWhisperAvailable, transcribeCommand } from '../ai/transcribe'
import { MEDIA_EXT, rateLimit, userKey } from '../security'
import { buildIndex } from '../../../shared/analysis'
import { probe, run } from '../media/ffmpeg'
import { fetchStock, searchStock, stockFile, stockOn } from '../media/stock'
import {
  initState,
  replay,
  seqDur,
  validateOp,
  type NewOp,
  type TimelineState,
} from '../../../shared/timeline'
import {
  CAPTION_STYLES,
  LOOK_IDS,
  TRANSITION_IDS,
  lookError,
  textError,
  type TextOverlay,
} from '../../../shared/fx'
import { buildSampleRaw } from '../../../shared/sample'
import type { RawIndex } from '../../../shared/types'

export const api = Router()
// with Cloudinary on, a change to a project's files outside a job is copied up a few seconds later (see cloud.ts)
api.use('/projects/:id', (req, res, next) => {
  if (cloudOn && req.method !== 'GET')
    res.on('finish', () => {
      if (res.statusCode < 400) pushSoon(req.params.id)
    })
  next()
})
const wrap = (fn: (req: AuthedRequest, res: Response) => unknown) => async (req: any, res: Response) => {
  try {
    await fn(req, res)
  } catch (e) {
    if (e instanceof OpError) {
      res.status(e.status).json({ error: e.message, ...e.extra })
      return
    }
    if (e instanceof z.ZodError) {
      res
        .status(400)
        .json({ error: e.issues.map(i => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') })
      return
    }
    console.error(e)
    if (!res.headersSent)
      res.status(500).json({ error: 'Something went wrong on the server. Check the server log for details.' })
  }
}
/** Stream the request body to a file (see saveBody); a body over the limit is refused with 413. */
const receive = async (req: AuthedRequest, dest: string, limit: number) => {
  const declared = Number(req.headers['content-length'] ?? 0)
  if (declared > limit) {
    req.resume()
    throw new OpError(413, `That file is over ${Math.round(limit / 1024 ** 2)} MB.`)
  }
  try {
    return await saveBody(req, dest, limit)
  } catch (e) {
    throw new OpError((e as any).status ?? 400, (e as Error).message)
  }
}
/** A project you own, or one shared with you to edit. */
const own = async (req: AuthedRequest) => {
  const p = (await db
    .prepare(
      'SELECT * FROM projects p WHERE p.id = ? AND (p.user_id = ? OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = ?))',
    )
    .get(req.params.id, req.user.id, req.user.id)) as ProjectRow | undefined
  if (!p) throw new OpError(404, 'Project not found.')
  await pullOnOpen(p.id)
  return p
}
/** Only the owner may delete a project or change who it is shared with. */
const ownerOnly = async (req: AuthedRequest) => {
  const p = await own(req)
  if (p.user_id !== req.user.id) throw new OpError(403, 'Only the owner of this project can do that.')
  return p
}
const membersOf = async (p: ProjectRow) => {
  const owner = (await db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(p.user_id)) as any
  const rows = (await db
    .prepare(
      'SELECT u.id, u.name, u.email, m.role FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ? ORDER BY m.added_at',
    )
    .all(p.id)) as any[]
  return [{ id: owner.id, name: owner.name, email: owner.email, role: 'owner' }, ...rows]
}
const ownRender = async (req: AuthedRequest) => {
  const r = (await db
    .prepare('SELECT * FROM renders WHERE id = ? AND user_id = ?')
    .get(req.params.rid, req.user.id)) as RenderRow | undefined
  if (!r) throw new OpError(404, 'Render not found.')
  return r
}
const count = async (sql: string, ...p: any[]) => Number(((await db.prepare(sql).get(...p)) as any)?.n ?? 0)
const mediaUrl = (pid: string, kind: string, updated: number) =>
  `/api/projects/${pid}/media/${kind}?v=${updated}`
async function projectSummary(p: ProjectRow) {
  const asset = json<Asset>(p.asset_json, { fileName: '' })
  const raw = json<RawIndex | null>(p.index_json, null)
  const stats = raw ? buildIndex(raw).stats : null
  const opCount = await count('SELECT COUNT(*) n FROM ops WHERE project_id = ?', p.id)
  const renders = await count(
    "SELECT COUNT(*) n FROM renders WHERE project_id = ? AND status = 'ready' AND kind != 'preview'",
    p.id,
  )
  const job = (await db
    .prepare("SELECT * FROM jobs WHERE project_id = ? AND type = 'ingest' ORDER BY created_at DESC LIMIT 1")
    .get(p.id)) as JobRow | undefined
  return {
    id: p.id,
    title: p.title,
    status: p.status,
    duration: p.duration,
    head: p.head,
    edits: opCount,
    renders,
    error: p.error,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    poster: asset.poster ? mediaUrl(p.id, 'poster', p.updated_at) : null,
    synthetic: !!asset.synthetic,
    stats,
    montage: !!readMontage(p.id),
    job: job ? publicJob(job) : null,
    transcript: raw ? { source: raw.source, engine: raw.engine ?? null, note: raw.note ?? null } : null,
    asset: {
      fileName: asset.fileName,
      width: asset.width,
      height: asset.height,
      fps: asset.fps,
      codec: asset.codec,
      size: asset.size,
      hasVideo: asset.hasVideo !== false,
    },
  }
}
/** Delete a project's files. Its jobs are stopped first (a running ffmpeg holds the video open, and on Windows
 *  an open file can't be deleted); if something still holds a file, it's tried again shortly rather than
 *  failing the deletion the person asked for. */
async function deleteProjectFiles(pid: string) {
  const live = (await db
    .prepare("SELECT id FROM jobs WHERE project_id = ? AND status IN ('queued', 'claimed', 'running')")
    .all(pid)) as { id: string }[]
  for (const j of live) await cancelJob(j.id)
  await forgetProject(pid).catch(e => console.warn(`[cloud] couldn't delete ${pid}: ${(e as Error).message}`))
  const dir = dirs.project(pid)
  const remove = () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
  try {
    remove()
  } catch (e) {
    console.warn(`[delete] ${pid}: ${(e as Error).message}; trying again in 30 s`)
    setTimeout(() => {
      try {
        remove()
      } catch (e2) {
        console.error(`[delete] ${pid} still not removed: ${(e2 as Error).message}`)
      }
    }, 30_000).unref()
  }
}

/* ---------- health + AI status ---------- */
api.get(
  '/health',
  wrap(async (_req, res) => {
    const p = providers()
    const ai = providerDetails()
    // report what will actually run: "local" without the package installed means speech segments
    if (p.transcribe === 'local' && !(await localWhisperAvailable())) {
      p.transcribe = 'none'
      ai.transcribe = { ...ai.transcribe, id: 'none', model: null, configured: false }
    }
    res.json({
      ok: true,
      version: '0.6.0',
      providers: p,
      ai,
      stock: stockOn(),
      vision: visionOn(),
      dub: ttsOn() && config.llm.id !== 'none',
      voices: VOICES,
      storage: cloudOn ? 'cloudinary' : 'disk',
    })
  }),
)
/** System status: workers, queue depth and job timings (p50/p95) over the last 24 hours. Totals only, across
 *  everyone; the only job details shown are your own recent failures. */
api.get(
  '/ops/status',
  requireUser,
  wrap(async (req, res) => {
    const t = now()
    const day = t - 24 * 3600_000
    const workers = ((await db.prepare('SELECT * FROM workers ORDER BY started_at').all()) as any[]).map(
      w => ({
        id: w.id,
        host: w.host,
        pid: w.pid,
        role: w.role,
        concurrency: w.concurrency,
        running: w.running,
        done: w.done,
        failed: w.failed,
        alive: t - Number(w.heartbeat_at) < 20000,
        seenAgo: t - Number(w.heartbeat_at),
        upFor: t - Number(w.started_at),
        self: w.id === queueStats().worker,
      }),
    )
    const counts = (await db
      .prepare(
        "SELECT type, status, COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'claimed', 'running') OR updated_at > ? GROUP BY type, status",
      )
      .all(day)) as { type: string; status: string; n: number }[]
    const fin = (await db
      .prepare(
        'SELECT type, status, created_at, started_at, finished_at, attempts FROM jobs WHERE finished_at > ? ORDER BY finished_at DESC LIMIT 2000',
      )
      .all(day)) as any[]
    const pct = (xs: number[], q: number) => {
      if (!xs.length) return null
      const s = [...xs].sort((a, b) => a - b)
      return Math.round(s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))])
    }
    const types = [...new Set([...counts.map(c => c.type), ...fin.map(f => f.type)])]
    const byType = types.map(type => {
      const done = fin.filter(f => f.type === type && f.status === 'done' && f.started_at)
      const run = done.map(f => Number(f.finished_at) - Number(f.started_at)),
        wait = done.map(f => Number(f.started_at) - Number(f.created_at))
      const c = (st: string) => Number(counts.find(x => x.type === type && x.status === st)?.n ?? 0)
      return {
        type,
        queued: c('queued'),
        running: c('running') + c('claimed'),
        done: c('done'),
        failed: c('failed'),
        canceled: c('canceled'),
        retried: done.filter(f => f.attempts > 1).length,
        p50: pct(run, 0.5),
        p95: pct(run, 0.95),
        waitP95: pct(wait, 0.95),
      }
    })
    const mine = (
      (await db
        .prepare(
          "SELECT j.type, j.error, j.updated_at FROM jobs j JOIN projects p ON p.id = j.project_id WHERE p.user_id = ? AND j.status = 'failed' AND j.updated_at > ? ORDER BY j.updated_at DESC LIMIT 5",
        )
        .all(req.user!.id, day)) as any[]
    ).map(j => ({ type: j.type, error: String(j.error ?? '').slice(0, 200), at: Number(j.updated_at) }))
    res.json({
      at: t,
      workers,
      types: byType,
      queued: byType.reduce((a, x) => a + x.queued, 0),
      running: byType.reduce((a, x) => a + x.running, 0),
      yourFailures: mine,
      runJobs: config.runJobs,
      cpu: cpuInfo(),
    })
  }),
)
api.get(
  '/ai/status',
  requireUser,
  wrap(async (_req, res) => {
    const d = providerDetails()
    res.json({ ...d, localWhisper: await localWhisperAvailable(), contextWords: config.llm.contextWords })
  }),
)
api.post(
  '/ai/test',
  requireUser,
  rateLimit('AI test', 6, 60_000, userKey),
  wrap(async (_req, res) => {
    if (config.llm.id === 'none') {
      res.json({
        ok: false,
        error: 'No AI provider is configured. Add a free key to backend/.env and restart the server.',
      })
      return
    }
    try {
      res.json(await pingLlm())
    } catch (e) {
      res.json({ ok: false, error: (e as Error).message })
    }
  }),
)

/* ---------- auth + account ---------- */
// failed sign-ins and password checks: 10 per 15 min per IP (successful ones are free)
const authLimit = rateLimit('sign-in', 10, 15 * 60_000, undefined, { failuresOnly: true })
const registerLimit = rateLimit('sign-up', 10, 60 * 60_000)
api.post(
  '/auth/register',
  registerLimit,
  wrap(async (req, res) => {
    const b = z
      .object({
        email: z.string().trim().email('Enter a valid email.'),
        name: z.string().trim().min(1, 'Enter your name.').max(80),
        password: z.string().min(8, 'Use at least 8 characters.').max(200),
      })
      .parse(req.body)
    if (await db.prepare('SELECT 1 FROM users WHERE email = ?').get(b.email.toLowerCase()))
      throw new OpError(409, 'An account with that email already exists. Sign in instead.')
    const u = await createUser(b.email, b.name, b.password)
    res.json({ token: signToken(u), user: u })
  }),
)
api.post(
  '/auth/login',
  authLimit,
  wrap(async (req, res) => {
    const b = z.object({ email: z.string().trim(), password: z.string() }).parse(req.body)
    const u = await checkPassword(b.email, b.password)
    if (!u) throw new OpError(401, 'That email and password don’t match an account.')
    res.json({ token: signToken(u), user: u })
  }),
)
api.get(
  '/me',
  requireUser,
  wrap((req, res) => res.json({ user: req.user })),
)
api.patch(
  '/me',
  requireUser,
  wrap(async (req, res) => {
    const b = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        settings: z
          .object({
            aggressiveness: z.number().min(0).max(100).optional(),
            keepJokes: z.boolean().optional(),
            planFirst: z.boolean().optional(),
            captionStyle: z.enum(CAPTION_STYLES).optional(),
            resolution: z.enum(['720', '1080', '4k', '2160', 'source']).optional(),
            cleanAudio: z.boolean().optional(),
            notify: z.boolean().optional(),
          })
          .optional(),
      })
      .parse(req.body)
    if (b.name) await db.prepare('UPDATE users SET name = ? WHERE id = ?').run(b.name, req.user.id)
    if (b.settings)
      await db
        .prepare('UPDATE users SET settings = ? WHERE id = ?')
        .run(JSON.stringify({ ...req.user.settings, ...b.settings }), req.user.id)
    res.json({ ok: true })
  }),
)
api.post(
  '/me/password',
  requireUser,
  authLimit,
  wrap(async (req, res) => {
    const b = z
      .object({ current: z.string(), next: z.string().min(8, 'Use at least 8 characters.').max(200) })
      .parse(req.body)
    if (!(await checkPassword(req.user.email, b.current)))
      throw new OpError(403, 'Your current password is not right.')
    await db
      .prepare('UPDATE users SET pass_hash = ? WHERE id = ?')
      .run(await bcrypt.hash(b.next, 10), req.user.id)
    res.json({ ok: true })
  }),
)
api.delete(
  '/me',
  requireUser,
  authLimit,
  wrap(async (req, res) => {
    const b = z.object({ password: z.string() }).parse(req.body ?? {})
    if (!(await checkPassword(req.user.email, b.password)))
      throw new OpError(403, 'Your password is not right, so nothing was deleted.')
    const pids = (
      (await db.prepare('SELECT id FROM projects WHERE user_id = ?').all(req.user.id)) as { id: string }[]
    ).map(r => r.id)
    for (const pid of pids) await deleteProjectFiles(pid)
    await db.transaction(async () => {
      await db.prepare('DELETE FROM agent_runs WHERE user_id = ?').run(req.user.id)
      await db.prepare('DELETE FROM users WHERE id = ?').run(req.user.id) // projects, ops, renders, shares cascade
    })
    res.json({ ok: true, projects: pids.length })
  }),
)
api.get(
  '/me/usage',
  requireUser,
  wrap(async (req, res) => {
    const since = now() - 30 * 86400_000
    const indexed = (
      (await db
        .prepare(
          "SELECT COALESCE(SUM(duration),0) d FROM projects WHERE user_id = ? AND status = 'ready' AND created_at > ?",
        )
        .get(req.user.id, since)) as any
    ).d
    const rendered = (
      (await db
        .prepare(
          "SELECT COALESCE(SUM(duration),0) d FROM renders WHERE user_id = ? AND kind != 'preview' AND status IN ('ready', 'expired') AND created_at > ?",
        )
        .get(req.user.id, since)) as any
    ).d
    const runs = await count(
      'SELECT COUNT(DISTINCT o.run_id) n FROM ops o JOIN projects p ON p.id = o.project_id WHERE p.user_id = ? AND o.run_id IS NOT NULL AND o.at > ?',
      req.user.id,
      since,
    )
    const ai = (await db
      .prepare(
        'SELECT COUNT(*) n, COALESCE(SUM(input_tokens),0) i, COALESCE(SUM(output_tokens),0) o, COALESCE(AVG(ms),0) ms, COALESCE(SUM(CASE WHEN ok = 1 THEN 0 ELSE 1 END),0) fails FROM agent_runs WHERE user_id = ? AND created_at > ?',
      )
      .get(req.user.id, since)) as any
    res.json({
      indexedMs: Number(indexed),
      renderedMs: Number(rendered),
      agentRuns: runs,
      aiRequests: Number(ai.n),
      aiTokensIn: Number(ai.i),
      aiTokensOut: Number(ai.o),
      aiAvgMs: Math.round(Number(ai.ms)),
      aiFallbacks: Number(ai.fails),
    })
  }),
)

/* ---------- projects ---------- */
api.get(
  '/projects',
  requireUser,
  wrap(async (req, res) => {
    const rows = (await db
      .prepare(
        'SELECT p.*, u.name AS owner_name FROM projects p JOIN users u ON u.id = p.user_id WHERE p.user_id = ? OR p.id IN (SELECT project_id FROM project_members WHERE user_id = ?) ORDER BY p.updated_at DESC',
      )
      .all(req.user.id, req.user.id)) as (ProjectRow & { owner_name: string })[]
    res.json({
      projects: await Promise.all(
        rows.map(async r => ({
          ...(await projectSummary(r)),
          shared: r.user_id !== req.user.id ? { owner: r.owner_name } : null,
        })),
      ),
    })
  }),
)
api.post(
  '/projects',
  requireUser,
  wrap(async (req, res) => {
    const b = z.object({ title: z.string().trim().min(1).max(140) }).parse(req.body)
    const pid = id('p_')
    await db
      .prepare(
        'INSERT INTO projects (id, user_id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(pid, req.user.id, b.title, 'uploading', now(), now())
    const p = (await db.prepare('SELECT * FROM projects WHERE id = ?').get(pid)) as ProjectRow
    res.json({ project: await projectSummary(p) })
  }),
)
api.get(
  '/projects/:id',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const snaps = (
      (await db
        .prepare(
          'SELECT id, name, version, state, created_at FROM snapshots WHERE project_id = ? ORDER BY created_at DESC',
        )
        .all(p.id)) as any[]
    ).map(s => ({ id: s.id, name: s.name, v: s.version, state: JSON.parse(s.state), at: s.created_at }))
    const asset = json<Asset>(p.asset_json, { fileName: '' })
    res.json({
      project: await projectSummary(p),
      index: json(p.index_json, null),
      ops: await loadOps(p.id),
      head: p.head,
      snapshots: snaps,
      media: {
        proxy: asset.proxy && !asset.synthetic ? mediaUrl(p.id, 'proxy', p.updated_at) : null,
        poster: asset.poster ? mediaUrl(p.id, 'poster', p.updated_at) : null,
        hasVideo: asset.hasVideo !== false,
      },
    })
  }),
)
api.patch(
  '/projects/:id',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const b = z.object({ title: z.string().trim().min(1).max(140) }).parse(req.body)
    await db.prepare('UPDATE projects SET title = ?, updated_at = ? WHERE id = ?').run(b.title, now(), p.id)
    res.json({ ok: true })
  }),
)
/* Sharing a project to edit together. Only people who already have a Cutline account can be added; no email
   is sent, so tell them yourself. Everyone on the project sees each other's cursor and edits live. */
api.get(
  '/projects/:id/members',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    res.json({ members: await membersOf(p), you: req.user.id, owner: p.user_id === req.user.id })
  }),
)
api.post(
  '/projects/:id/members',
  requireUser,
  rateLimit('invite', 30, 60 * 60_000, userKey),
  wrap(async (req, res) => {
    const p = await ownerOnly(req)
    const b = z.object({ email: z.string().trim().toLowerCase().email().max(200) }).parse(req.body)
    const u = (await db.prepare('SELECT id, name FROM users WHERE email = ?').get(b.email)) as
      { id: string; name: string } | undefined
    if (!u)
      throw new OpError(404, 'No Cutline account uses that email. Ask them to sign up, then add them again.')
    if (u.id === p.user_id) throw new OpError(400, 'That’s you; you already own this project.')
    if ((await count('SELECT COUNT(*) n FROM project_members WHERE project_id = ?', p.id)) >= 10)
      throw new OpError(400, 'A project can be shared with at most 10 people.')
    await db
      .prepare(
        `INSERT INTO project_members (project_id, user_id, role, added_at) VALUES (?, ?, 'editor', ?)${isPostgres ? ' ON CONFLICT DO NOTHING' : ' ON CONFLICT (project_id, user_id) DO NOTHING'}`,
      )
      .run(p.id, u.id, now())
    const members = await membersOf(p)
    emit(p.id, { type: 'members', members })
    res.json({ members })
  }),
)
api.delete(
  '/projects/:id/members/:uid',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    // the owner removes anyone; a member can leave
    if (p.user_id !== req.user.id && req.params.uid !== req.user.id)
      throw new OpError(403, 'Only the owner can remove other people.')
    await db
      .prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?')
      .run(p.id, req.params.uid)
    const members = await membersOf(p)
    emit(p.id, { type: 'members', members, removed: req.params.uid })
    evict(p.id, req.params.uid)
    res.json({ members })
  }),
)
api.delete(
  '/projects/:id',
  requireUser,
  wrap(async (req, res) => {
    const p = await ownerOnly(req)
    await deleteProjectFiles(p.id)
    await db.prepare('DELETE FROM projects WHERE id = ?').run(p.id)
    res.json({ ok: true })
  }),
)
api.get(
  '/projects/:id/media/:kind',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const a = json<Asset>(p.asset_json, { fileName: '' })
    const f = req.params.kind === 'proxy' ? a.proxy : req.params.kind === 'poster' ? a.poster : undefined
    if (!f || !(await pullFile(f))) throw new OpError(404, 'Not ready yet.')
    res.sendFile(f, { headers: { 'Cache-Control': 'private, max-age=3600' } })
  }),
)

/* ---------- what's on screen ---------- */
api.get(
  '/projects/:id/frames',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const raw = json<RawIndex | null>(p.index_json, null)
    const job = (await db
      .prepare("SELECT * FROM jobs WHERE project_id = ? AND type = 'vision' ORDER BY created_at DESC LIMIT 1")
      .get(p.id)) as JobRow | undefined
    res.json({
      frames: raw?.frames ?? [],
      step: raw?.frameStep ?? null,
      on: visionOn(),
      job: job ? publicJob(job) : null,
    })
  }),
)
api.post(
  '/projects/:id/frames',
  requireUser,
  rateLimit('frame analysis', 10, 60 * 60_000),
  wrap(async (req, res) => {
    const p = await own(req)
    if (!visionOn()) throw new OpError(503, 'Looking at frames needs a GEMINI_API_KEY in backend/.env.')
    if (!p.index_json) throw new OpError(409, 'This project is still being processed.')
    await cancelWhere('vision', { projectId: p.id })
    res.json({ jobId: await enqueue('vision', p.id, { projectId: p.id }, 2) })
  }),
)
api.get(
  '/projects/:id/frames/:n',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const n = Number(req.params.n)
    if (!Number.isInteger(n) || n < 1 || n > 99999) throw new OpError(400, 'Bad frame number.')
    const f = path.join(dirs.project(p.id), 'frames', `f_${String(n).padStart(5, '0')}.jpg`)
    if (!(await pullFile(f))) throw new OpError(404, 'No such frame.')
    res.sendFile(f, { headers: { 'Cache-Control': 'private, max-age=86400' } })
  }),
)

/* ---------- resumable uploads ---------- */
const partPath = (uid: string, n: number) => path.join(dirs.parts(uid), String(n))
const expectedSize = (u: any, n: number) => (n === u.parts_total - 1 ? u.size - n * u.part_size : u.part_size)
/** Parts on disk with the right size. The files are the source of truth, so parallel parts can't race. */
function partsOnDisk(u: any): number[] {
  const dir = dirs.parts(u.id)
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .map(Number)
    .filter(n => Number.isInteger(n) && n >= 0 && n < u.parts_total)
    .filter(n => {
      try {
        return fs.statSync(partPath(u.id, n)).size === expectedSize(u, n)
      } catch {
        return false
      }
    })
    .sort((a, b) => a - b)
}
api.post(
  '/projects/:id/uploads',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const b = z
      .object({
        fileName: z.string().min(1).max(255),
        size: z.number().int().positive(),
        partSize: z
          .number()
          .int()
          .min(256 * 1024)
          .max(64 * 1024 ** 2)
          .optional(),
      })
      .parse(req.body)
    if (b.size > config.maxUpload)
      throw new OpError(
        413,
        `That file is ${(b.size / 1024 ** 3).toFixed(1)} GB; the limit is ${(config.maxUpload / 1024 ** 3).toFixed(0)} GB.`,
      )
    const ext = path.extname(b.fileName).toLowerCase()
    if (!MEDIA_EXT.includes(ext))
      throw new OpError(
        415,
        `“${ext || 'no extension'}” files can’t be edited. Upload a video (MP4, MOV, MKV, WebM…) or audio (MP3, WAV, M4A…).`,
      )
    // resume an unfinished upload of the same file instead of starting again
    const existing = (await db
      .prepare(
        "SELECT * FROM uploads WHERE project_id = ? AND file_name = ? AND size = ? AND status = 'open'",
      )
      .get(p.id, b.fileName, b.size)) as any
    if (existing) {
      res.json({
        uploadId: existing.id,
        partSize: existing.part_size,
        partsTotal: existing.parts_total,
        received: partsOnDisk(existing),
        resumed: true,
      })
      return
    }
    const partSize = b.partSize ?? config.partSize
    const total = Math.ceil(b.size / partSize)
    const uid = id('up_')
    await db
      .prepare(
        'INSERT INTO uploads (id, project_id, file_name, size, part_size, parts_total, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(uid, p.id, b.fileName, b.size, partSize, total, now())
    ensure(dirs.parts(uid))
    res.json({ uploadId: uid, partSize, partsTotal: total, received: [], resumed: false })
  }),
)
const upload = async (req: AuthedRequest) => {
  const u = (await db
    .prepare(
      'SELECT u.* FROM uploads u JOIN projects p ON p.id = u.project_id WHERE u.id = ? AND p.user_id = ?',
    )
    .get(req.params.uid, req.user.id)) as any
  if (!u) throw new OpError(404, 'Upload not found.')
  return u
}
api.get(
  '/uploads/:uid',
  requireUser,
  wrap(async (req, res) => {
    const u = await upload(req)
    res.json({
      uploadId: u.id,
      partSize: u.part_size,
      partsTotal: u.parts_total,
      received: partsOnDisk(u),
      status: u.status,
    })
  }),
)
api.put(
  '/uploads/:uid/parts/:n',
  requireUser,
  express.raw({ type: '*/*', limit: 65 * 1024 ** 2 }),
  wrap(async (req, res) => {
    const u = await upload(req)
    const n = Number(req.params.n)
    if (u.status !== 'open') throw new OpError(409, 'This upload is already finished.')
    if (!Number.isInteger(n) || n < 0 || n >= u.parts_total)
      throw new OpError(400, 'Part number out of range.')
    const body = req.body as Buffer
    const expected = expectedSize(u, n)
    if (!Buffer.isBuffer(body) || body.length !== expected)
      throw new OpError(400, `Part ${n} should be ${expected} bytes, got ${body?.length ?? 0}.`)
    // write then rename, so a half-written part is never counted
    const tmp = partPath(u.id, n) + '.tmp-' + Math.random().toString(36).slice(2)
    ensure(dirs.parts(u.id))
    fs.writeFileSync(tmp, body)
    fs.renameSync(tmp, partPath(u.id, n))
    const got = partsOnDisk(u)
    await db.prepare('UPDATE uploads SET received = ? WHERE id = ?').run(JSON.stringify(got), u.id)
    res.json({ received: got.length, total: u.parts_total })
  }),
)
api.post(
  '/uploads/:uid/complete',
  requireUser,
  wrap(async (req, res) => {
    const u = await upload(req)
    const got = partsOnDisk(u)
    if (u.status === 'done') {
      res.json({ jobId: null, alreadyDone: true })
      return
    }
    if (got.length !== u.parts_total)
      throw new OpError(409, `Still missing ${u.parts_total - got.length} part(s).`, { received: got })
    const ext = path.extname(u.file_name).toLowerCase() || '.mp4'
    const dest = path.join(ensure(dirs.project(u.project_id)), 'original' + ext)
    await db.prepare("UPDATE uploads SET status = 'done' WHERE id = ?").run(u.id)
    try {
      await assembleParts(u.id, u.parts_total, dest)
    } catch (e) {
      await db.prepare("UPDATE uploads SET status = 'open' WHERE id = ?").run(u.id)
      throw e
    }
    const asset: Asset = { fileName: u.file_name, original: dest, size: u.size }
    await db
      .prepare(
        "UPDATE projects SET asset_json = ?, status = 'indexing', error = NULL, updated_at = ? WHERE id = ?",
      )
      .run(JSON.stringify(asset), now(), u.project_id)
    const jobId = await enqueue('ingest', u.project_id, { projectId: u.project_id }, 2)
    res.json({ jobId })
  }),
)
api.post(
  '/projects/:id/reindex',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const a = json<Asset>(p.asset_json, { fileName: '' })
    if (a.synthetic) throw new OpError(400, 'The sample project has no real footage to index.')
    if (!a.original || !fs.existsSync(a.original))
      throw new OpError(
        409,
        'The original upload is missing, so it can’t be indexed again. Upload the file again.',
      )
    if (
      await count(
        "SELECT COUNT(*) n FROM jobs WHERE project_id = ? AND type = 'ingest' AND status IN ('queued', 'claimed', 'running')",
        p.id,
      )
    )
      throw new OpError(409, 'This project is already being indexed.')
    await db
      .prepare("UPDATE projects SET status = 'indexing', error = NULL, updated_at = ? WHERE id = ?")
      .run(now(), p.id)
    res.json({ jobId: await enqueue('ingest', p.id, { projectId: p.id }, 2) })
  }),
)

/* ---------- op log ---------- */
const opSchema = z.object({
  type: z.string(),
  author: z.enum(['user', 'agent']),
  runId: z.string().max(60).nullish(),
  label: z.string().min(1).max(200),
  p: z.any(),
})
/* The extra audio track: upload a voice-over or your own music (up to 60 MB). It is converted to AAC and
   referenced by an id; placing it on the timeline is an ordinary edit (addAudio), so it can be undone. */
api.post(
  '/projects/:id/audio',
  requireUser,
  rateLimit('audio upload', 30, 60 * 60_000, userKey),
  express.raw({ type: () => true, limit: '60mb' }),
  wrap(async (req, res) => {
    const p = await own(req)
    const body = req.body as Buffer
    if (!Buffer.isBuffer(body) || body.length < 1000)
      throw new OpError(400, 'Send the audio file as the request body.')
    const name =
      String(req.query.name ?? 'audio')
        .replace(/[^\w .()-]+/g, '')
        .slice(0, 80) || 'audio'
    const asset = id('a_')
    const dir = ensure(dirs.audio(p.id))
    const tmp = path.join(dir, `${asset}.upload`)
    const out = path.join(dir, `${asset}.m4a`)
    fs.writeFileSync(tmp, body)
    try {
      const info = await probe(tmp).catch(() => null)
      if (!info?.hasAudio) throw new OpError(400, 'That file has no audio FFmpeg can read.')
      if (info.duration > 30 * 60_000) throw new OpError(400, 'Extra audio can be up to 30 minutes long.')
      await run('ffmpeg', [
        '-y',
        '-i',
        tmp,
        '-vn',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-ar',
        '48000',
        '-ac',
        '2',
        out,
      ])
      res.json({ asset, name, dur: info.duration })
    } finally {
      fs.rmSync(tmp, { force: true })
    }
  }),
)
api.get(
  '/projects/:id/audio/:asset',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const f = /^[\w-]{4,40}$/.test(req.params.asset)
      ? path.join(dirs.audio(p.id), `${req.params.asset}.m4a`)
      : null
    if (!(await pullFile(f))) throw new OpError(404, 'No such audio clip.')
    res.sendFile(f!, { headers: { 'Cache-Control': 'private, max-age=86400' } })
  }),
)
/* Match a reference style: upload a video you made or have rights to; it is measured and then deleted. */
api.post(
  '/projects/:id/style',
  requireUser,
  rateLimit('style reference', 10, 60 * 60_000, userKey),
  wrap(async (req, res) => {
    const p = await own(req)
    const name =
      String(req.query.name ?? 'reference')
        .replace(/[^\w .()-]+/g, '')
        .slice(0, 80) || 'reference'
    const file = path.join(ensure(path.join(dirs.project(p.id), 'style-in')), `${id('ref_')}.bin`)
    // streamed to disk, so a large reference never sits in memory
    const size = await receive(req, file, 500 * 1024 ** 2)
    if (size < 10_000) {
      fs.rmSync(file, { force: true })
      throw new OpError(400, 'Send the reference video as the request body.')
    }
    const jobId = await enqueue('style', p.id, { projectId: p.id, file, name }, 1)
    res.json({ jobId })
  }),
)
api.get(
  '/projects/:id/style',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const job = (await db
      .prepare("SELECT * FROM jobs WHERE project_id = ? AND type = 'style' ORDER BY created_at DESC LIMIT 1")
      .get(p.id)) as JobRow | undefined
    res.json({
      profile: fs.existsSync(styleFile(p.id)) ? json(fs.readFileSync(styleFile(p.id), 'utf8'), null) : null,
      job: job ? publicJob(job) : null,
      vision: visionOn(),
    })
  }),
)
api.delete(
  '/projects/:id/style',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    fs.rmSync(styleFile(p.id), { force: true })
    forgetLater(styleFile(p.id))
    res.json({ ok: true })
  }),
)
/* ---------- multi-cam: extra camera angles (see jobs/angle.ts) ---------- */
api.post(
  '/projects/:id/angles',
  requireUser,
  rateLimit('camera angle', 20, 60 * 60_000, userKey),
  wrap(async (req, res) => {
    const p = await own(req)
    if (!p.index_json) {
      req.resume()
      throw new OpError(409, 'Wait until the main recording has been processed, then add angles.')
    }
    const { state } = replay(await loadOps(p.id), p.head, p.duration)
    if ((state.cams?.angles.length ?? 0) >= 4) {
      req.resume()
      throw new OpError(400, 'A project can have up to four extra camera angles.')
    }
    const name = (
      String(req.query.name ?? 'Angle')
        .replace(/[^\w .()-]+/g, '')
        .replace(/\.[a-z0-9]{2,4}$/i, '')
        .slice(0, 60) || 'Angle'
    ).trim()
    const ext = path.extname(String(req.query.name ?? '')).toLowerCase() || '.mp4'
    if (!MEDIA_EXT.includes(ext)) {
      req.resume()
      throw new OpError(415, 'Add a video file as a camera angle.')
    }
    const aid = id('ang_')
    const file = path.join(ensure(anglesDir(p.id)), aid + ext)
    await receive(req, file, config.maxUpload)
    res.json({
      angleId: aid,
      jobId: await enqueue('angle', p.id, { projectId: p.id, angleId: aid, name, userId: req.user.id }, 2),
    })
  }),
)
api.get(
  '/projects/:id/angles/:aid/proxy',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const f = /^ang_[\w-]{4,30}$/.test(req.params.aid)
      ? path.join(anglesDir(p.id), `${req.params.aid}.proxy.mp4`)
      : null
    if (!(await pullFile(f))) throw new OpError(404, 'Not ready yet.')
    res.sendFile(f!, { headers: { 'Cache-Control': 'private, max-age=3600' } })
  }),
)
/* ---------- make a video from clips and photos (see jobs/montage.ts) ---------- */
api.get(
  '/projects/:id/montage',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const job = (await db
      .prepare(
        "SELECT * FROM jobs WHERE project_id = ? AND type = 'montage' ORDER BY created_at DESC LIMIT 1",
      )
      .get(p.id)) as JobRow | undefined
    res.json({
      montage: montageSummary(p.id),
      job: job ? publicJob(job) : null,
      ai: config.llm.id !== 'none',
      vision: visionOn(),
    })
  }),
)
api.post(
  '/projects/:id/montage/files',
  requireUser,
  rateLimit('montage upload', 300, 60 * 60_000, userKey),
  wrap(async (req, res) => {
    const p = await own(req)
    const name =
      String(req.query.name ?? 'file')
        .replace(/[^\w .()-]+/g, '')
        .slice(0, 120) || 'file'
    const ext = path.extname(name).toLowerCase()
    const kind = PHOTO_EXT.includes(ext) ? 'photo' : MEDIA_EXT.includes(ext) ? 'video' : null
    if (!kind) {
      req.resume()
      throw new OpError(
        415,
        `“${ext || 'no extension'}” files can’t go in a video. Add clips (MP4, MOV, WebM…) or photos (JPG, PNG, WebP).`,
      )
    }
    const st = readMontage(p.id) ?? emptyMontage()
    if (st.files.length >= 60) {
      req.resume()
      throw new OpError(400, 'A video can be made from at most 60 files.')
    }
    const rec: MontageFileRec = { id: id('m_'), name, ext, kind, size: 0 }
    const file = montageFile(p.id, rec)
    rec.size = await receive(
      req,
      file,
      kind === 'photo' ? 40 * 1024 ** 2 : Math.min(config.maxUpload, 4 * 1024 ** 3),
    )
    const info = await probe(file).catch(() => null)
    if (!info?.hasVideo) {
      fs.rmSync(file, { force: true })
      throw new OpError(400, `“${name}” isn’t a ${kind} FFmpeg can read.`)
    }
    await run('ffmpeg', [
      '-y',
      ...(kind === 'video' ? ['-ss', String(Math.min(1, info.duration / 3000))] : []),
      '-i',
      file,
      '-frames:v',
      '1',
      '-vf',
      'scale=320:-2',
      '-q:v',
      '5',
      thumbFile(p.id, rec.id),
    ]).catch(() => {})
    const fresh = readMontage(p.id) ?? emptyMontage()
    fresh.files.push(rec)
    writeMontage(p.id, fresh)
    res.json({ file: rec, dur: kind === 'video' ? info.duration : 0, w: info.width, h: info.height })
  }),
)
api.get(
  '/projects/:id/montage/files/:fid/thumb',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    if (!/^m_[\w-]{4,30}$/.test(req.params.fid)) throw new OpError(400, 'Bad file id.')
    const f = thumbFile(p.id, req.params.fid)
    if (!(await pullFile(f))) throw new OpError(404, 'No thumbnail.')
    res.sendFile(f, { headers: { 'Cache-Control': 'private, max-age=86400' } })
  }),
)
api.delete(
  '/projects/:id/montage/files/:fid',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const st = readMontage(p.id)
    const f = st?.files.find(x => x.id === req.params.fid)
    if (!st || !f) throw new OpError(404, 'No such file.')
    fs.rmSync(montageFile(p.id, f), { force: true })
    fs.rmSync(thumbFile(p.id, f.id), { force: true })
    forgetLater(montageFile(p.id, f))
    forgetLater(thumbFile(p.id, f.id))
    st.files = st.files.filter(x => x.id !== f.id)
    writeMontage(p.id, st)
    res.json({ files: st.files })
  }),
)
api.patch(
  '/projects/:id/montage/order',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const b = z.object({ ids: z.array(z.string()).max(60) }).parse(req.body)
    const st = readMontage(p.id)
    if (!st) throw new OpError(404, 'No files yet.')
    const pos = new Map(b.ids.map((x, k) => [x, k]))
    st.files.sort((a, c) => (pos.get(a.id) ?? 999) - (pos.get(c.id) ?? 999))
    writeMontage(p.id, st)
    res.json({ files: st.files })
  }),
)
api.post(
  '/projects/:id/montage/pieces/:k',
  requireUser,
  rateLimit('montage', 60, 60 * 60_000, userKey),
  wrap(async (req, res) => {
    const p = await own(req)
    const b = z.object({ file: z.string().min(1).max(40) }).parse(req.body)
    const k = Number(req.params.k)
    const st = readMontage(p.id)
    if (!st?.plan || !st.applied) throw new OpError(400, 'Make the video first.')
    if (!Number.isInteger(k) || !st.plan.pieces[k]) throw new OpError(404, 'There is no such piece.')
    if (!st.files.some(f => f.id === b.file)) throw new OpError(404, 'That file isn’t in this video’s files.')
    if (
      await count(
        "SELECT COUNT(*) n FROM jobs WHERE project_id = ? AND type IN ('montage', 'montage-swap', 'ingest') AND status IN ('queued', 'claimed', 'running')",
        p.id,
      )
    )
      throw new OpError(409, 'The video is being worked on. Try again when it’s done.')
    res.json({ jobId: await enqueue('montage-swap', p.id, { projectId: p.id, k, file: b.file }, 2) })
  }),
)
api.post(
  '/projects/:id/montage',
  requireUser,
  rateLimit('montage', 20, 60 * 60_000, userKey),
  wrap(async (req, res) => {
    const p = await own(req)
    const b = z
      .object({ prompt: z.string().max(1000), aspect: z.enum(['16:9', '9:16', '1:1']).nullish() })
      .parse(req.body)
    const st = readMontage(p.id)
    if (!st?.files.length) throw new OpError(400, 'Add some clips or photos first.')
    if (
      await count(
        "SELECT COUNT(*) n FROM jobs WHERE project_id = ? AND type IN ('montage', 'ingest') AND status IN ('queued', 'claimed', 'running')",
        p.id,
      )
    )
      throw new OpError(409, 'This video is already being made.')
    st.prompt = b.prompt.trim()
    st.aspect = b.aspect ?? null
    st.applied = false
    writeMontage(p.id, st)
    await db
      .prepare("UPDATE projects SET status = 'indexing', error = NULL, updated_at = ? WHERE id = ?")
      .run(now(), p.id)
    res.json({ jobId: await enqueue('montage', p.id, { projectId: p.id }, 2) })
  }),
)
api.post(
  '/projects/:id/ops',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const b = z
      .object({
        baseHead: z.number().int().min(0),
        ops: z.array(opSchema).min(1).max(500),
        clientId: z.string().max(40).optional(),
        rebase: z.boolean().optional(),
      })
      .parse(req.body)
    const out = await commitOps(p, b.baseHead, b.ops as NewOp[], { rebase: b.rebase, userId: req.user.id })
    emit(p.id, {
      type: 'ops',
      head: out.head,
      records: out.records,
      clientId: b.clientId,
      by: { id: req.user.id, name: req.user.name },
    })
    res.json(out)
  }),
)
api.patch(
  '/projects/:id/head',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const b = z.object({ head: z.number().int().min(0), clientId: z.string().optional() }).parse(req.body)
    if (b.head > (await count('SELECT COUNT(*) n FROM ops WHERE project_id = ?', p.id)))
      throw new OpError(400, 'Version does not exist.')
    await db.prepare('UPDATE projects SET head = ?, updated_at = ? WHERE id = ?').run(b.head, now(), p.id)
    emit(p.id, { type: 'head', head: b.head, clientId: b.clientId })
    res.json({ head: b.head })
  }),
)
api.post(
  '/projects/:id/snapshots',
  requireUser,
  wrap(async (req, res) => {
    const p = await own(req)
    const b = z.object({ name: z.string().trim().min(1).max(100) }).parse(req.body)
    const ops = await loadOps(p.id)
    const { state } = replay(ops, p.head, p.duration)
    const sid = id('s_')
    await db
      .prepare(
        'INSERT INTO snapshots (id, project_id, name, version, state, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(sid, p.id, b.name, p.head, JSON.stringify(state), now())
    res.json({ snapshot: { id: sid, name: b.name, v: p.head, state, at: now() } })
  }),
)

/* ---------- agent ---------- */
const historySchema = z
  .array(z.object({ role: z.enum(['user', 'agent']), text: z.string().max(4000) }))
  .max(30)
  .optional() as z.ZodType<Turn[] | undefined>
const prefsSchema = z
  .object({ aggressiveness: z.number().min(0).max(100).optional(), keepJokes: z.boolean().optional() })
  .optional()

// The demo episode with the real AI, no account needed. The browser sends its demo timeline; it is
// checked like a snapshot before the agent reads it. Rate-limited per visitor.
const DEMO_RAW = buildSampleRaw()
const DEMO_IX = buildIndex(DEMO_RAW)
api.post(
  '/demo/agent',
  rateLimit('demo AI', 25, 15 * 60_000),
  wrap(async (req, res) => {
    const b = z
      .object({
        instruction: z.string().trim().min(1).max(1000),
        history: historySchema,
        state: z.any().optional(),
        prefs: prefsSchema,
      })
      .parse(req.body)
    const base = initState(DEMO_RAW.duration)
    let st: TimelineState = base
    const s = b.state
    if (
      s &&
      typeof s === 'object' &&
      !validateOp(base, { type: 'setState', author: 'user', label: 'demo', p: { state: s } })
    ) {
      const list = <T>(x: unknown, n: number) => (Array.isArray(x) ? (x.slice(0, n) as T[]) : [])
      st = {
        ...base,
        v1: list(s.v1, 2000),
        removed: list(s.removed, 2000),
        broll: list(s.broll, 100),
        shorts: list(s.shorts, 50),
        markers: list(s.markers, 100),
        cap: {
          on: s.cap?.on !== false,
          style: (CAPTION_STYLES as readonly string[]).includes(s.cap?.style) ? s.cap.style : 'clean',
          edits: {},
          look: s.cap?.look && !lookError(s.cap.look) ? s.cap.look : {},
          tr:
            s.cap?.tr &&
            !validateOp(base, {
              type: 'captionTranslate',
              author: 'user',
              label: 'demo',
              p: { tr: s.cap.tr },
            })
              ? s.cap.tr
              : null,
        },
      }
      // the creative layer, checked piece by piece so the AI only ever reads valid state
      const fx = s.fx && typeof s.fx === 'object' ? s.fx : {}
      st.fx = {
        trans: {},
        transAll: TRANSITION_IDS.includes(fx.transAll) ? fx.transAll : null,
        look: LOOK_IDS.includes(fx.look) ? fx.look : null,
        transMs:
          typeof fx.transMs === 'number' && fx.transMs >= 150 && fx.transMs <= 2000 ? fx.transMs : null,
      }
      if (fx.trans && typeof fx.trans === 'object')
        for (const [k, v] of Object.entries(fx.trans).slice(0, 500))
          if (Number.isFinite(+k) && (TRANSITION_IDS.includes(v as string) || v === 'none'))
            st.fx.trans[k] = v as any
      st.texts = list<TextOverlay>(s.texts, 100).filter(
        t => t && typeof t.id === 'string' && !textError(t, base.duration),
      )
      if (
        s.audio &&
        typeof s.audio === 'object' &&
        !validateOp(base, { type: 'setAudio', author: 'user', label: 'demo', p: s.audio })
      )
        st.audio = { ...base.audio, ...s.audio }
    }
    const steps: string[] = []
    const t0 = Date.now()
    const out = await planEdit(
      DEMO_IX,
      st,
      [],
      b.instruction,
      b.prefs ?? {},
      step => steps.push(step),
      b.history,
    )
    res.json({ plan: out.plan, steps, ms: Date.now() - t0, provider: out.provider, model: out.model })
  }),
)

// Caption translation: every kept line, translated by the AI in batches, keyed by sentence number.
api.post(
  '/translate',
  rateLimit('caption translation', 12, 15 * 60_000),
  wrap(async (req, res) => {
    const b = z
      .object({
        lang: z.string().trim().min(2).max(40),
        lines: z
          .array(z.object({ i: z.number().int().min(0), text: z.string().max(600) }))
          .min(1)
          .max(3000),
      })
      .parse(req.body)
    if (config.llm.id === 'none') {
      res.status(503).json({ error: 'Translation needs an AI provider. Add a free key in Settings.' })
      return
    }
    const r = await translateLines(b.lang, b.lines)
    if (!Object.keys(r.lines).length) {
      res.status(502).json({ error: 'The AI returned no translation. Try again.' })
      return
    }
    res.json({ lang: b.lang, ...r })
  }),
)

// Stock B-roll: search Pexels, then fetch the chosen clip once so preview and export share it.
const stockGuard = (res: Response) => {
  if (!stockOn()) {
    res
      .status(503)
      .json({ error: 'Stock footage is off. Add a free PEXELS_API_KEY to backend/.env to search it.' })
    return false
  }
  return true
}
api.get(
  '/stock/search',
  rateLimit('stock search', 60, 15 * 60_000),
  wrap(async (req, res) => {
    if (!stockGuard(res)) return
    const q = z.string().trim().min(2).max(80).parse(req.query.q)
    try {
      res.json({ clips: await searchStock(q) })
    } catch (e: any) {
      res.status(e.status ?? 502).json({ error: e.message })
    }
  }),
)
api.post(
  '/stock/:id',
  rateLimit('stock download', 30, 15 * 60_000),
  wrap(async (req, res) => {
    if (!stockGuard(res)) return
    try {
      res.json({ clip: await fetchStock(String(req.params.id)) })
    } catch (e: any) {
      res.status(e.status ?? 502).json({ error: e.message })
    }
  }),
)
api.get('/stock/:id/file', async (req, res) => {
  const f = stockFile(String(req.params.id))
  // a clip this server doesn't have yet (a new server or a wiped disk) is downloaded again
  if (f && !fs.existsSync(f) && stockOn()) await fetchStock(String(req.params.id)).catch(() => {})
  if (!f || !fs.existsSync(f)) {
    res.status(404).json({ error: 'Not found' })
    return
  }
  res.setHeader('Cache-Control', 'public, max-age=86400')
  res.sendFile(f)
})

// A spoken instruction from the microphone, to text. Works signed in or in the demo.
api.post(
  '/voice',
  rateLimit('voice command', 40, 15 * 60_000),
  express.raw({ type: () => true, limit: 12 * 1024 ** 2 }),
  wrap(async (req, res) => {
    const buf = req.body as Buffer
    if (!Buffer.isBuffer(buf) || buf.length < 800)
      throw new OpError(400, 'That recording was too short. Hold the mic button while you speak.')
    try {
      res.json({
        text: await transcribeCommand(
          buf,
          String(req.headers['content-type'] ?? 'audio/webm'),
          String(req.query.hint ?? '').slice(0, 300),
        ),
      })
    } catch (e) {
      const m = (e as Error).message
      if (m === 'no-cloud-stt') throw new OpError(501, 'No cloud transcription is configured.')
      throw new OpError(502, m)
    }
  }),
)
api.post(
  '/projects/:id/agent',
  requireUser,
  rateLimit('AI', 30, 60 * 60_000, userKey),
  wrap(async (req, res) => {
    const p = await own(req)
    const b = z
      .object({
        instruction: z.string().trim().min(1).max(2000),
        requestId: z.string().max(40).optional(),
        history: historySchema,
      })
      .parse(req.body)
    const raw = json<RawIndex | null>(p.index_json, null)
    if (!raw) throw new OpError(409, 'This project is still being indexed.')
    const ix = buildIndex(raw)
    const ops = (await loadOps(p.id)).slice(0, p.head)
    const { state } = replay(ops, ops.length, p.duration)
    const s = req.user.settings as any
    const t0 = Date.now()
    const out = await planEdit(
      ix,
      state,
      ops,
      b.instruction,
      { aggressiveness: s.aggressiveness, keepJokes: s.keepJokes },
      step => emit(p.id, { type: 'agent.step', requestId: b.requestId, step }),
      b.history,
    )
    const ms = Date.now() - t0
    await db
      .prepare(
        'INSERT INTO agent_runs (id, user_id, project_id, provider, model, instruction, input_tokens, output_tokens, ms, ok, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id('ar_'),
        req.user.id,
        p.id,
        out.provider,
        out.model,
        b.instruction.slice(0, 500),
        out.usage?.input ?? 0,
        out.usage?.output ?? 0,
        ms,
        out.error ? 0 : 1,
        out.error ?? null,
        now(),
      )
    res.json({
      plan: out.plan,
      baseHead: p.head,
      ms,
      provider: out.provider,
      model: out.model,
      usage: out.usage,
    })
  }),
)

/* ---------- renders ---------- */
const resolutionFrom = (v: unknown): RenderOptions['resolution'] =>
  v === '720' ? '720' : v === '4k' || v === '2160' ? '2160' : v === 'source' ? 'source' : '1080'
api.post(
  '/projects/:id/renders',
  requireUser,
  rateLimit('render', 40, 60 * 60_000, userKey),
  wrap(async (req, res) => {
    const p = await own(req)
    const b = z
      .object({
        targets: z.array(z.string()).min(1).max(10),
        resolution: z.enum(['720', '1080', '2160', '4k', 'source']).optional(),
        cleanAudio: z.boolean().optional(),
        dub: z
          .object({
            lang: z.string().trim().min(2).max(40),
            voice: z.enum(VOICES.map(v => v.id) as [string, ...string[]]),
          })
          .optional(),
      })
      .parse(req.body)
    const s = req.user.settings as any
    if (b.dub && (!ttsOn() || config.llm.id === 'none'))
      throw new OpError(
        503,
        'Dubbing needs a free GEMINI_API_KEY in backend/.env (it translates and speaks the lines).',
      )
    const options: RenderOptions = {
      resolution: resolutionFrom(b.resolution ?? s.resolution ?? DEFAULT_RENDER_OPTIONS.resolution),
      cleanAudio: b.cleanAudio ?? !!s.cleanAudio,
      ...(b.dub ? { dub: b.dub } : {}),
    }
    const { state } = replay(await loadOps(p.id), p.head, p.duration)
    const out: ReturnType<typeof publicRender>[] = []
    for (const t of b.targets) {
      const short = state.shorts.find(x => x.id === t)
      if (t !== 'main' && !short) throw new OpError(400, `Unknown sequence ${t}.`)
      const rid = id('r_')
      await db
        .prepare(
          'INSERT INTO renders (id, project_id, user_id, target, title, kind, version, options, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          rid,
          p.id,
          req.user.id,
          t,
          `${t === 'main' ? 'Main edit' : short!.title}${b.dub ? ` (${b.dub.lang} dub)` : ''}`,
          t === 'main' ? 'main' : 'short',
          p.head,
          JSON.stringify(options),
          now(),
          now(),
        )
      await enqueue('render', p.id, { renderId: rid }, 2)
      out.push(publicRender((await db.prepare('SELECT * FROM renders WHERE id = ?').get(rid)) as RenderRow))
    }
    res.json({
      renders: out,
      expected: b.targets.map(t =>
        t === 'main' ? seqDur(state.v1) : seqDur(state.shorts.find(x => x.id === t)!.ranges),
      ),
    })
  }),
)
/** Exact preview: a few seconds around the playhead through the real export engine (every effect exactly as
 *  exported), at 720p so it's quick. It isn't listed with exports and replaces the project's previous one. */
api.post(
  '/projects/:id/preview',
  requireUser,
  rateLimit('preview', 60, 60 * 60_000, userKey),
  wrap(async (req, res) => {
    const p = await own(req)
    const b = z
      .object({
        at: z.number().min(0),
        before: z.number().min(0).max(5000).optional(),
        after: z.number().min(500).max(8000).optional(),
      })
      .parse(req.body)
    const { state } = replay(await loadOps(p.id), p.head, p.duration)
    const total = seqDur(state.v1)
    if (!total) throw new OpError(400, 'The edit is empty.')
    const a = Math.max(0, Math.min(b.at - (b.before ?? 1500), total - 1000)),
      e = Math.min(total, a + (b.before ?? 1500) + (b.after ?? 3500))
    for (const old of (await db
      .prepare("SELECT id FROM renders WHERE project_id = ? AND user_id = ? AND kind = 'preview'")
      .all(p.id, req.user.id)) as { id: string }[]) {
      await cancelWhere('render', { renderId: old.id }).catch(() => {})
      fs.rmSync(path.join(dirs.renders(p.id), old.id), { recursive: true, force: true })
      forgetLater(path.join(dirs.renders(p.id), old.id))
      await db.prepare('DELETE FROM renders WHERE id = ?').run(old.id)
    }
    const rid = id('r_')
    const options: RenderOptions = {
      resolution: '720',
      cleanAudio: !!(req.user.settings as any)?.cleanAudio,
      window: { a, b: e },
    }
    await db
      .prepare(
        'INSERT INTO renders (id, project_id, user_id, target, title, kind, version, options, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        rid,
        p.id,
        req.user.id,
        'main',
        'Exact preview',
        'preview',
        p.head,
        JSON.stringify(options),
        now(),
        now(),
      )
    await enqueue('render', p.id, { renderId: rid }, 3)
    res.json({
      render: publicRender((await db.prepare('SELECT * FROM renders WHERE id = ?').get(rid)) as RenderRow),
      from: a,
      to: e,
    })
  }),
)
api.get(
  '/renders',
  requireUser,
  wrap(async (req, res) => {
    const rows = (await db
      .prepare(
        'SELECT r.*, p.title AS project_title, s.token AS share_token, s.approved_by AS approved_by, (SELECT COUNT(*) FROM comments c WHERE c.share_token = s.token) AS comment_count FROM renders r JOIN projects p ON p.id = r.project_id LEFT JOIN shares s ON s.render_id = r.id WHERE r.user_id = ? AND r.kind <> ? ORDER BY r.created_at DESC LIMIT 200',
      )
      .all(req.user.id, 'preview')) as any[]
    res.json({
      renders: rows.map(r => ({
        ...publicRender(r),
        projectTitle: r.project_title,
        shareToken: r.share_token ?? null,
        approvedBy: r.approved_by ?? null,
        comments: Number(r.comment_count ?? 0),
      })),
    })
  }),
)
api.get(
  '/renders/:rid/file',
  requireUser,
  wrap(async (req, res) => {
    const r = await ownRender(req)
    if (!r.file_path || !(await pullFile(r.file_path)))
      throw new OpError(
        404,
        r.status === 'expired'
          ? 'This render expired and its file was removed. Render it again from the editor.'
          : 'This render is not ready.',
      )
    const name = `${
      r.title
        .replace(/[^\w\- ]+/g, '')
        .trim()
        .slice(0, 60) || 'render'
    }.mp4`
    if (req.query.inline) res.sendFile(r.file_path)
    else res.download(r.file_path, name)
  }),
)
api.post(
  '/renders/:rid/retry',
  requireUser,
  wrap(async (req, res) => {
    const r = await ownRender(req)
    if (['queued', 'rendering'].includes(r.status)) throw new OpError(409, 'This render is still running.')
    await db
      .prepare(
        "UPDATE renders SET status = 'queued', error = NULL, progress = 0, segments_done = 0, updated_at = ? WHERE id = ?",
      )
      .run(now(), r.id)
    await enqueue('render', r.project_id, { renderId: r.id }, 2)
    res.json({ ok: true })
  }),
)
api.post(
  '/renders/:rid/cancel',
  requireUser,
  wrap(async (req, res) => {
    const r = await ownRender(req)
    if (!['queued', 'rendering'].includes(r.status))
      throw new OpError(409, 'Only queued or running renders can be cancelled.')
    const n = await cancelWhere('render', { renderId: r.id })
    if (!n) await updateRender(r.id, { status: 'canceled' })
    res.json({ ok: true })
  }),
)
api.delete(
  '/renders/:rid',
  requireUser,
  wrap(async (req, res) => {
    const r = await ownRender(req)
    await cancelWhere('render', { renderId: r.id })
    fs.rmSync(path.join(dirs.renders(r.project_id), r.id), { recursive: true, force: true })
    forgetLater(path.join(dirs.renders(r.project_id), r.id))
    await db.prepare('DELETE FROM renders WHERE id = ?').run(r.id)
    res.json({ ok: true })
  }),
)

/* ---------- review links: private by default, public only via an unguessable token ---------- */
api.post(
  '/renders/:rid/share',
  requireUser,
  wrap(async (req, res) => {
    const r = await ownRender(req)
    if (r.status !== 'ready') throw new OpError(409, 'Only finished renders can be shared.')
    const existing = (await db.prepare('SELECT token FROM shares WHERE render_id = ?').get(r.id)) as
      { token: string } | undefined
    const token = existing?.token ?? id('sh_') + id('')
    if (!existing)
      await db
        .prepare('INSERT INTO shares (token, render_id, user_id, created_at) VALUES (?, ?, ?, ?)')
        .run(token, r.id, req.user.id, now())
    res.json({ token })
  }),
)
api.delete(
  '/renders/:rid/share',
  requireUser,
  wrap(async (req, res) => {
    const r = await ownRender(req)
    await db.prepare('DELETE FROM shares WHERE render_id = ?').run(r.id)
    res.json({ ok: true })
  }),
)
const shareByToken = async (token: string) => {
  const s = (await db
    .prepare(
      'SELECT s.*, r.title, r.kind, r.duration, r.status AS render_status, r.file_path, r.created_at AS render_created, p.title AS project_title, u.name AS owner FROM shares s JOIN renders r ON r.id = s.render_id JOIN projects p ON p.id = r.project_id JOIN users u ON u.id = s.user_id WHERE s.token = ?',
    )
    .get(token)) as any
  if (!s) throw new OpError(404, 'This review link doesn’t exist or was turned off.')
  return s
}
const publicLimit = rateLimit('review', 30, 60_000)
api.get(
  '/public/shares/:token',
  publicLimit,
  wrap(async (req, res) => {
    const s = await shareByToken(req.params.token)
    const comments = (
      (await db
        .prepare(
          'SELECT id, author, at_ms, body, created_at FROM comments WHERE share_token = ? ORDER BY at_ms, created_at',
        )
        .all(s.token)) as any[]
    ).map(c => ({
      id: c.id,
      author: c.author,
      at: Number(c.at_ms),
      text: c.body,
      createdAt: Number(c.created_at),
    }))
    res.json({
      title: s.title,
      kind: s.kind,
      duration: s.duration,
      projectTitle: s.project_title,
      owner: s.owner,
      available: s.render_status === 'ready' && !!s.file_path && fs.existsSync(s.file_path),
      approvedBy: s.approved_by,
      approvedAt: s.approved_at,
      comments,
    })
  }),
)
api.get(
  '/public/shares/:token/video',
  wrap(async (req, res) => {
    const s = await shareByToken(req.params.token)
    if (s.render_status !== 'ready' || !s.file_path || !(await pullFile(s.file_path)))
      throw new OpError(410, 'This video expired.')
    res.sendFile(s.file_path, { headers: { 'Cache-Control': 'private, max-age=600' } })
  }),
)
const nameSchema = z.string().trim().min(1, 'Add your name.').max(60)
api.post(
  '/public/shares/:token/comments',
  rateLimit('comment', 10, 60_000),
  wrap(async (req, res) => {
    const s = await shareByToken(req.params.token)
    const b = z
      .object({
        author: nameSchema,
        text: z.string().trim().min(1).max(1000),
        at: z
          .number()
          .min(0)
          .max(24 * 3600_000),
      })
      .parse(req.body)
    if ((await count('SELECT COUNT(*) n FROM comments WHERE share_token = ?', s.token)) >= 500)
      throw new OpError(429, 'This review link has too many comments.')
    const cid = id('c_')
    await db
      .prepare(
        'INSERT INTO comments (id, share_token, author, at_ms, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(cid, s.token, b.author, Math.round(b.at), b.text, now())
    res.json({ comment: { id: cid, author: b.author, at: Math.round(b.at), text: b.text, createdAt: now() } })
  }),
)
api.post(
  '/public/shares/:token/approve',
  rateLimit('approve', 10, 60_000),
  wrap(async (req, res) => {
    const s = await shareByToken(req.params.token)
    const b = z.object({ author: nameSchema, approved: z.boolean().default(true) }).parse(req.body)
    await db
      .prepare('UPDATE shares SET approved_by = ?, approved_at = ? WHERE token = ?')
      .run(b.approved ? b.author : null, b.approved ? now() : null, s.token)
    res.json({ ok: true })
  }),
)
