// Make one video from many clips and photos (see shared/montage.ts). The job looks at every file, asks the AI
// for a plan (or uses the rules), renders each piece at the same size and frame rate (photos with a slow zoom or
// pan, clips trimmed, a blurred fill where a piece's shape doesn't match), joins them into the project's source
// video and hands over to indexing. When indexing finishes, the plan's transitions, look, music and titles are
// committed as one AI run (applyMontage), so the result opens in the editor fully editable.
import fs from 'node:fs'
import path from 'node:path'
import { db, json, now, type Asset, type ProjectRow } from '../db'
import { emit } from '../realtime'
import { dirs, ensure } from '../storage'
import { probe, run, scenes, silences } from '../media/ffmpeg'
import { enqueue, onFinalFailure, register } from './queue'
import { chatJSON } from '../ai/llm'
import { describeFrames, visionOn } from '../ai/vision'
import { config } from '../config'
import { commitOps } from '../ops'
import {
  ASPECTS,
  PLAN_SYSTEM,
  bestStart,
  cleanPlan,
  montageOps,
  pieceStarts,
  planPrompt,
  rulePlan,
  type MontageFile,
  type MontagePlan,
  type Piece,
} from '../../../shared/montage'

export const PHOTO_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.bmp']
export interface MontageFileRec {
  id: string
  name: string
  ext: string
  kind: 'video' | 'photo'
  size: number
}
export interface MontageState {
  files: MontageFileRec[]
  prompt: string
  aspect: string | null
  plan: MontagePlan | null
  info: MontageFile[] | null
  applied: boolean
  planner: string | null
  note: string | null
}
export const montageDir = (pid: string) => path.join(dirs.project(pid), 'montage')
const stateFile = (pid: string) => path.join(montageDir(pid), 'montage.json')
export const montageFile = (pid: string, f: MontageFileRec) => path.join(montageDir(pid), f.id + f.ext)
export const thumbFile = (pid: string, fid: string) => path.join(montageDir(pid), `${fid}.thumb.jpg`)
export function readMontage(pid: string): MontageState | null {
  try {
    return JSON.parse(fs.readFileSync(stateFile(pid), 'utf8'))
  } catch {
    return null
  }
}
export function writeMontage(pid: string, st: MontageState) {
  ensure(montageDir(pid))
  fs.writeFileSync(stateFile(pid), JSON.stringify(st))
}
export const emptyMontage = (): MontageState => ({
  files: [],
  prompt: '',
  aspect: null,
  plan: null,
  info: null,
  applied: false,
  planner: null,
  note: null,
})

const setProject = async (pid: string, fields: Record<string, unknown>) => {
  await db
    .prepare(
      `UPDATE projects SET ${Object.keys(fields)
        .map(k => `${k} = @${k}`)
        .join(', ')}, updated_at = @u WHERE id = @id`,
    )
    .run({ ...fields, u: now(), id: pid })
  emit(pid, { type: 'project', fields })
}

/** Look at one file: size, length, sound, shot changes. */
async function inspect(pid: string, f: MontageFileRec): Promise<MontageFile> {
  const file = montageFile(pid, f)
  const info = await probe(file)
  if (f.kind === 'photo')
    return {
      id: f.id,
      name: f.name,
      kind: 'photo',
      dur: 0,
      w: info.width || 1920,
      h: info.height || 1080,
      hasAudio: false,
      speech: 0,
      desc: [],
      scenes: [],
    }
  if (!info.hasVideo)
    throw new Error(`“${f.name}” has no picture. Add sound as music or a voice-over in the editor instead.`)
  const sc = await scenes(file).catch(() => [])
  let speech = 0
  if (info.hasAudio) {
    const sil = await silences(file, -35, 0.4).catch(() => [])
    speech = Math.max(0, 1 - sil.reduce((a, x) => a + x.e - x.s, 0) / Math.max(1, info.duration))
  }
  return {
    id: f.id,
    name: f.name,
    kind: 'video',
    dur: info.duration,
    w: info.width,
    h: info.height,
    hasAudio: info.hasAudio,
    speech: Math.round(speech * 100) / 100,
    desc: [],
    scenes: sc,
  }
}

/** Describe a frame or two of every file, so the AI knows what it is ordering. Skipped without a vision model. */
async function describeAll(pid: string, files: MontageFileRec[], info: MontageFile[], signal: AbortSignal) {
  const dir = ensure(path.join(montageDir(pid), 'look'))
  fs.rmSync(dir, { recursive: true, force: true })
  ensure(dir)
  const owners: [number, number][] = []
  const names: string[] = []
  for (const [k, f] of files.entries()) {
    const it = info[k]
    const at = it.kind === 'photo' ? [0] : it.dur > 12000 ? [0.2, 0.6] : [0.4]
    for (const [j, q] of at.entries()) {
      const out = path.join(dir, `f_${String(names.length + 1).padStart(5, '0')}.jpg`)
      await run(
        'ffmpeg',
        [
          '-y',
          ...(it.kind === 'video' ? ['-ss', ((it.dur * q) / 1000).toFixed(2)] : []),
          '-i',
          montageFile(pid, f),
          '-frames:v',
          '1',
          '-vf',
          'scale=384:-2',
          '-q:v',
          '6',
          out,
        ],
        { signal },
      ).catch(() => {})
      if (fs.existsSync(out)) {
        names.push(path.basename(out))
        owners.push([k, j])
      }
    }
  }
  const notes = await describeFrames(dir, names, 1, () => {}, signal).catch(() => [])
  for (const n of notes) {
    const o = owners[n.t]
    if (o) info[o[0]].desc.push(n.text)
  }
  fs.rmSync(dir, { recursive: true, force: true })
}

/** Render one piece at the output size: a trimmed clip, or a photo with a slow move. */
async function renderPiece(
  pid: string,
  p: Piece,
  f: MontageFileRec,
  it: MontageFile,
  W: number,
  H: number,
  out: string,
  signal: AbortSignal,
) {
  const src = montageFile(pid, f)
  const d = (p.e - p.s) / 1000
  const shapeOff = Math.abs(Math.log(it.w / (it.h || 1) / (W / H))) > 0.15
  // a piece whose shape differs a lot from the video sits on a blurred, filled copy of itself instead of being cropped hard
  const fit = (w: number, h: number) =>
    shapeOff
      ? `split[a][b];[a]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=24:2,eq=brightness=-0.06[bg];[b]scale=${w}:${h}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`
      : `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`
  const enc = [
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-r',
    '30',
    '-c:a',
    'aac',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-b:a',
    '160k',
  ]
  if (it.kind === 'photo') {
    const N = Math.max(2, Math.round(d * 30))
    const z =
      p.motion === 'in'
        ? `min(1+0.16*on/${N},1.16)`
        : p.motion === 'out'
          ? `1.16-0.16*on/${N}`
          : p.motion === 'left' || p.motion === 'right'
            ? '1.12'
            : '1'
    const x =
      p.motion === 'left'
        ? `(iw-iw/zoom)*on/${N}`
        : p.motion === 'right'
          ? `(iw-iw/zoom)*(1-on/${N})`
          : 'iw/2-(iw/zoom/2)'
    // drawn at twice the size first, so the zoom stays smooth
    const vf = `${fit(W * 2, H * 2)},setsar=1,zoompan=z='${z}':x='${x}':y='ih/2-(ih/zoom/2)':d=${N}:s=${W}x${H}:fps=30,format=yuv420p`
    await run(
      'ffmpeg',
      [
        '-y',
        '-i',
        src,
        '-f',
        'lavfi',
        '-t',
        d.toFixed(3),
        '-i',
        'anullsrc=r=48000:cl=stereo',
        '-filter_complex',
        `[0:v]${vf}[v]`,
        '-map',
        '[v]',
        '-map',
        '1:a',
        '-frames:v',
        String(N),
        '-t',
        d.toFixed(3),
        ...enc,
        out,
      ],
      { signal },
    )
  } else {
    const audio = p.audio && it.hasAudio
    await run(
      'ffmpeg',
      [
        '-y',
        '-ss',
        (p.s / 1000).toFixed(3),
        '-t',
        d.toFixed(3),
        '-i',
        src,
        ...(audio ? [] : ['-f', 'lavfi', '-t', d.toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo']),
        '-filter_complex',
        `[0:v]${fit(W, H)},setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${d.toFixed(3)}[v]${audio ? ';[0:a]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,apad,atrim=end=' + d.toFixed(3) + ',afade=t=in:d=0.03,afade=t=out:st=' + Math.max(0, d - 0.04).toFixed(3) + ':d=0.04[a]' : ''}`,
        '-map',
        '[v]',
        '-map',
        audio ? '[a]' : '1:a',
        '-t',
        d.toFixed(3),
        ...enc,
        out,
      ],
      { signal },
    )
  }
}

const piecesDir = (pid: string) => ensure(path.join(montageDir(pid), 'pieces'))
const pieceFile = (pid: string, k: number) => path.join(piecesDir(pid), `p${String(k).padStart(4, '0')}.mp4`)
async function joinPieces(pid: string, n: number, signal: AbortSignal) {
  const work = piecesDir(pid)
  fs.writeFileSync(
    path.join(work, 'list.txt'),
    Array.from({ length: n }, (_, k) => `file 'p${String(k).padStart(4, '0')}.mp4'`).join('\n'),
  )
  const dest = path.join(dirs.project(pid), 'original.mp4'),
    tmp = dest + '.join.mp4'
  await run(
    'ffmpeg',
    ['-y', '-f', 'concat', '-safe', '0', '-i', 'list.txt', '-c', 'copy', '-movflags', '+faststart', tmp],
    { cwd: work, signal },
  )
  fs.renameSync(tmp, dest)
  return dest
}

/** Swap the file in one piece of a finished montage. The piece keeps its length, so every edit made since (cuts,
 *  titles, music, captions) stays where it was; only that piece is rebuilt, then the pieces are joined again. */
register('montage-swap', async ({ payload, progress, signal }) => {
  const pid: string = payload.projectId
  const k: number = payload.k
  const st = readMontage(pid)
  if (!st?.plan || !st.info) throw new Error('This video has no plan to change.')
  const piece = st.plan.pieces[k]
  if (!piece) throw new Error('That piece is no longer in the video.')
  const fi = st.files.findIndex(f => f.id === payload.file)
  if (fi < 0) throw new Error('That file was removed.')
  await setProject(pid, { status: 'indexing', error: null })
  progress(0.05, 'looking at the new file')
  // files added after the video was made haven't been looked at yet
  while (st.info.length < st.files.length) st.info.push(null as any)
  const byId = new Map(st.info.filter(Boolean).map(i => [i.id, i]))
  const info = byId.get(payload.file) ?? (await inspect(pid, st.files[fi]))
  st.info[fi] = info
  const len = piece.e - piece.s
  const s = info.kind === 'photo' ? 0 : bestStart(info, len)
  const next = {
    ...piece,
    file: info.id,
    s,
    e: s + len,
    motion: info.kind === 'photo' ? (piece.motion === 'none' ? 'in' : piece.motion) : 'none',
    audio: info.kind === 'video' && info.hasAudio && info.speech > 0.45,
  } as Piece
  const [W, H] = ASPECTS[st.plan.aspect]
  // pieces from before swapping existed were deleted after joining: rebuild them all once
  const missing = st.plan.pieces.map((_, j) => j).filter(j => j !== k && !fs.existsSync(pieceFile(pid, j)))
  for (const [n, j] of missing.entries()) {
    const p = st.plan.pieces[j]
    const f = st.files.findIndex(x => x.id === p.file)
    if (f < 0)
      throw new Error('A file this video uses was removed, so it can’t be rebuilt. Make the video again.')
    await renderPiece(
      pid,
      p,
      st.files[f],
      st.info[f] ?? (await inspect(pid, st.files[f])),
      W,
      H,
      pieceFile(pid, j),
      signal,
    )
    progress(0.1 + (0.5 * (n + 1)) / missing.length, `rebuilding piece ${n + 1}/${missing.length}`)
  }
  progress(0.65, `building piece ${k + 1} from “${st.files[fi].name}”`)
  await renderPiece(pid, next, st.files[fi], info, W, H, pieceFile(pid, k), signal)
  progress(0.85, 'joining the pieces')
  const dest = await joinPieces(pid, st.plan.pieces.length, signal)
  st.plan.pieces[k] = next
  writeMontage(pid, st)
  emit(pid, { type: 'montage', plan: st.plan, planner: st.planner, note: null })
  const p = (await db.prepare('SELECT * FROM projects WHERE id = ?').get(pid)) as ProjectRow
  const asset = {
    ...json<Asset>(p.asset_json, { fileName: 'montage.mp4' }),
    original: dest,
    size: fs.statSync(dest).size,
  }
  await setProject(pid, { asset_json: JSON.stringify(asset) })
  progress(1, 'swapped; now indexing')
  await enqueue('ingest', pid, { projectId: pid }, 2)
  return { piece: k, file: st.files[fi].name }
})
onFinalFailure(j => {
  if (j.type === 'montage-swap' && j.project_id)
    void setProject(j.project_id, { status: 'ready', error: null })
})

register('montage', async ({ payload, progress, signal }) => {
  const pid: string = payload.projectId
  const p = (await db.prepare('SELECT * FROM projects WHERE id = ?').get(pid)) as ProjectRow | undefined
  if (!p) return { skipped: 'project deleted' }
  const st = readMontage(pid)
  if (!st?.files.length) throw new Error('Add some clips or photos first.')
  await setProject(pid, { status: 'indexing', error: null })
  progress(0.02, 'looking at your files')
  const info: MontageFile[] = []
  for (const [k, f] of st.files.entries()) {
    if (!fs.existsSync(montageFile(pid, f))) throw new Error(`“${f.name}” is missing. Add it again.`)
    info.push(
      await inspect(pid, f).catch(e => {
        throw new Error(`Couldn’t read “${f.name}”: ${(e as Error).message}`)
      }),
    )
    progress(0.02 + (0.13 * (k + 1)) / st.files.length, `looking at your files (${k + 1}/${st.files.length})`)
  }
  if (visionOn()) {
    progress(0.16, 'seeing what is in each file')
    await describeAll(pid, st.files, info, signal)
  }

  progress(0.25, 'planning the video')
  const prompt = st.prompt + (st.aspect ? ` (format: ${st.aspect})` : '')
  let plan: MontagePlan
  let planner = 'rules'
  let note: string | null = null
  if (config.llm.id !== 'none') {
    try {
      const r = await chatJSON(
        [
          { role: 'system', content: PLAN_SYSTEM },
          { role: 'user', content: planPrompt(info, prompt) },
        ],
        { maxTokens: 4096 },
      )
      plan = cleanPlan(r.data, info, prompt)
      planner = `${r.provider.label} (${r.provider.model})`
    } catch (e) {
      plan = rulePlan(info, prompt)
      note = `The AI couldn’t plan this (${(e as Error).message}), so the built-in rules did.`
    }
  } else plan = rulePlan(info, prompt)
  if (st.aspect && ['16:9', '9:16', '1:1'].includes(st.aspect))
    plan.aspect = st.aspect as MontagePlan['aspect']
  if (!plan.summary)
    plan.summary = `${plan.pieces.length} pieces, ${(pieceStarts(plan).total / 1000).toFixed(0)} s, ${plan.aspect}${plan.transition ? `, ${plan.transition} transitions` : ', straight cuts'}${plan.look ? `, ${plan.look} look` : ''}${plan.music ? `, ${plan.music} music` : ''}.`
  Object.assign(st, { plan, info, planner, note, applied: false })
  writeMontage(pid, st)
  emit(pid, { type: 'montage', plan, planner, note })

  const [W, H] = ASPECTS[plan.aspect]
  const work = piecesDir(pid)
  fs.rmSync(work, { recursive: true, force: true })
  ensure(work)
  const byId = new Map(st.files.map((f, k) => [f.id, k]))
  for (const [k, piece] of plan.pieces.entries()) {
    const fi = byId.get(piece.file)!
    await renderPiece(
      pid,
      piece,
      st.files[fi],
      info[fi],
      W,
      H,
      path.join(work, `p${String(k).padStart(4, '0')}.mp4`),
      signal,
    )
    progress(0.3 + (0.6 * (k + 1)) / plan.pieces.length, `building piece ${k + 1}/${plan.pieces.length}`)
  }
  progress(0.92, 'joining the pieces')
  // the pieces are kept, so one can be swapped later without rebuilding the rest
  const dest = await joinPieces(pid, plan.pieces.length, signal)
  // a remake starts a fresh edit: the old edits were made against the old video
  await db.prepare('DELETE FROM ops WHERE project_id = ?').run(pid)
  await db.prepare('DELETE FROM snapshots WHERE project_id = ?').run(pid)
  const asset: Asset = { fileName: 'montage.mp4', original: dest, size: fs.statSync(dest).size }
  await setProject(pid, { asset_json: JSON.stringify(asset), head: 0, index_json: null })
  progress(1, 'made the video; now indexing')
  await enqueue('ingest', pid, { projectId: pid }, 2)
  return { pieces: plan.pieces.length, planner, aspect: plan.aspect }
})
onFinalFailure(j => {
  if (j.type === 'montage' && j.project_id)
    void setProject(j.project_id, { status: 'failed', error: j.error })
})

/** Once the joined video is indexed: the plan's edits go in as one AI run. Called at the end of ingest. */
export async function applyMontage(pid: string) {
  const st = readMontage(pid)
  if (!st?.plan || st.applied) return
  const p = (await db.prepare('SELECT * FROM projects WHERE id = ?').get(pid)) as ProjectRow | undefined
  if (!p) return
  const { starts, total } = pieceStarts(st.plan)
  // the joined video can be a few ms off the plan: keep the joins inside it
  const ok = starts.filter(t => t < p.duration - 300)
  const ops = montageOps(st.plan, 'montage' + Date.now().toString(36), ok, Math.min(total, p.duration))
  try {
    const out = await commitOps(p, p.head, ops, { userId: p.user_id })
    emit(pid, {
      type: 'ops',
      head: out.head,
      records: out.records,
      clientId: 'montage',
      by: { id: 'ai', name: 'AI' },
    })
  } catch (e) {
    console.warn('[montage] edits not applied:', (e as Error).message)
  }
  st.applied = true
  writeMontage(pid, st)
}
export const montageSummary = (pid: string) => {
  const st = readMontage(pid)
  return st
    ? {
        files: st.files,
        prompt: st.prompt,
        aspect: st.aspect,
        plan: st.plan,
        planner: st.planner,
        note: st.note,
        applied: st.applied,
      }
    : null
}
