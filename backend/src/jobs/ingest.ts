// Indexing pipeline: probe -> proxy -> poster -> audio + peaks -> silences -> shots -> transcript.
import fs from 'node:fs'
import path from 'node:path'
import { db, json, now, type Asset, type ProjectRow } from '../db'
import { emit } from '../realtime'
import { dirs, ensure } from '../storage'
import {
  extractAudio,
  loudness,
  makePoster,
  makeProxy,
  motionTrack,
  peaks,
  probe,
  run,
  scenes,
  silences,
} from '../media/ffmpeg'
import { speechSegments, transcribe } from '../ai/transcribe'
import { enqueue, onFinalFailure, register } from './queue'
import { describeFrames, sampleFrames, visionOn } from '../ai/vision'
import { buildIndex } from '../../../shared/analysis'
import type { RawIndex } from '../../../shared/types'
import { applyMontage } from './montage'

const setProject = async (pid: string, fields: Record<string, unknown>) => {
  const keys = Object.keys(fields)
  await db
    .prepare(
      `UPDATE projects SET ${keys.map(k => `${k} = @${k}`).join(', ')}, updated_at = @u WHERE id = @id`,
    )
    .run({ ...fields, u: now(), id: pid })
  emit(pid, { type: 'project', fields })
}

register('ingest', async ({ payload, progress, signal }) => {
  const pid: string = payload.projectId
  const p = (await db.prepare('SELECT * FROM projects WHERE id = ?').get(pid)) as ProjectRow | undefined
  if (!p) return { skipped: 'project deleted' }
  const asset = json<Asset>(p.asset_json, { fileName: 'upload' })
  const dir = ensure(dirs.project(pid))
  const src = asset.original
  if (!src || !fs.existsSync(src)) throw new Error('The uploaded file is missing. Upload it again.')
  await setProject(pid, { status: 'indexing', error: null })

  progress(0.02, 'probe')
  const info = await probe(src).catch(() => {
    throw new Error('This file isn’t a video or audio file FFmpeg can read.')
  })
  if (!info.hasAudio && !info.hasVideo) throw new Error('This file has no audio or video streams.')
  if (info.duration < 1000) throw new Error('This recording is shorter than a second.')
  Object.assign(asset, {
    width: info.width,
    height: info.height,
    fps: info.fps,
    codec: info.codec,
    size: fs.statSync(src).size,
    hasAudio: info.hasAudio,
    hasVideo: info.hasVideo,
  })
  await setProject(pid, { duration: info.duration, asset_json: JSON.stringify(asset) })

  const proxy = path.join(dir, 'proxy.mp4')
  await makeProxy(src, proxy, info.duration, f => progress(0.04 + f * 0.3, 'proxy'), info.hasVideo)
  asset.proxy = proxy
  if (info.hasVideo) {
    const poster = path.join(dir, 'poster.jpg')
    await makePoster(proxy, poster, Math.min(info.duration * 0.15, 20000)).catch(() => {})
    if (fs.existsSync(poster)) asset.poster = poster
  }
  await setProject(pid, { asset_json: JSON.stringify(asset) })

  progress(0.36, 'audio')
  let pk: number[] = [],
    sil: { s: number; e: number }[] = []
  if (info.hasAudio) {
    const audio = path.join(dir, 'audio.mp3')
    await extractAudio(src, audio)
    asset.audio = audio
    pk = await peaks(audio)
    progress(0.45, 'silences')
    sil = await silences(audio)
    asset.loudness = await loudness(audio, signal).catch(() => null)
  }
  // The editor can open now: the proxy plays, the waveform and pauses are known. Until the transcript
  // arrives, stretches of speech stand in for words; cuts are in source time, so they stay valid after.
  const early = (words: RawIndex['words'], upto: number, source: RawIndex['source']) => {
    const rest = speechSegments(sil, info.duration).filter(w => w.s >= upto)
    const raw: RawIndex = {
      id: pid,
      duration: info.duration,
      source,
      words: [...words, ...rest],
      scenes: [],
      silences: sil,
      peaks: pk,
      engine: 'processing',
      partial: { upto },
    }
    return db
      .prepare('UPDATE projects SET index_json = ?, asset_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(raw), JSON.stringify(asset), now(), pid)
      .then(() => emit(pid, { type: 'index', partial: true, upto }))
  }
  await early([], 0, 'segments')
  progress(0.52, 'scenes')
  const sc = info.hasVideo ? await scenes(proxy).catch(() => []) : []
  const focus = info.hasVideo ? await motionTrack(proxy, signal).catch(() => undefined) : undefined

  progress(0.56, 'transcript')
  let lastEarly = 0
  const onPartial = (ws: RawIndex['words'], upto: number) => {
    if (Date.now() - lastEarly < 3000) return
    lastEarly = Date.now()
    void early(ws, upto, 'whisper').catch(() => {})
  }
  const t = info.hasAudio
    ? await transcribe(
        asset.audio!,
        dir,
        info.duration,
        sil,
        f => progress(0.56 + f * 0.36, 'transcript'),
        onPartial,
      )
    : { words: [], source: 'segments' as const, engine: 'none', note: 'This file has no audio track.' }
  const words = t.words.length ? t.words : speechSegments(sil, info.duration)

  progress(0.94, 'analysis')
  const raw: RawIndex = {
    id: pid,
    duration: info.duration,
    source: t.words.length ? t.source : 'segments',
    words,
    scenes: sc,
    silences: sil,
    peaks: pk,
    focus,
    engine: t.engine,
    note: t.note,
  }
  const ix = buildIndex(raw)
  await db
    .prepare('UPDATE projects SET index_json = ?, asset_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(raw), JSON.stringify(asset), now(), pid)
  await setProject(pid, { status: 'ready' })
  emit(pid, { type: 'index', partial: false })
  // a video made from clips and photos: its transitions, look, music and titles go in now (one AI run)
  await applyMontage(pid).catch(e => console.warn('[montage]', (e as Error).message))
  progress(1, 'done')
  // what's on screen is worked out afterwards, so the editor opens without waiting for it
  if (info.hasVideo && visionOn()) await enqueue('vision', pid, { projectId: pid }, 2)
  return {
    words: ix.stats.words,
    lines: ix.stats.lines,
    fillers: ix.stats.fillers,
    retakes: ix.stats.retakes,
    shots: ix.stats.shots,
    source: raw.source,
    engine: t.engine,
    note: t.note ?? null,
  }
})

/** Describe what's on screen through the recording (see ai/vision.ts) and add it to the index. */
register('vision', async ({ payload, progress, signal }) => {
  const pid: string = payload.projectId
  const p = (await db.prepare('SELECT * FROM projects WHERE id = ?').get(pid)) as ProjectRow | undefined
  if (!p?.index_json) return { skipped: 'no index' }
  const asset = json<Asset>(p.asset_json, { fileName: '' })
  const src = asset.proxy && fs.existsSync(asset.proxy) ? asset.proxy : asset.original
  if (!src || !fs.existsSync(src) || asset.hasVideo === false) return { skipped: 'no video' }
  progress(0.02, 'sampling frames')
  const dir = path.join(dirs.project(pid), 'frames')
  const { step, files } = await sampleFrames(src, p.duration, dir, signal)
  const notes = await describeFrames(
    dir,
    files,
    step,
    f => progress(0.05 + f * 0.93, 'looking at frames'),
    signal,
  )
  // re-read: the transcript or motion track may have been updated while this ran
  const fresh = (await db.prepare('SELECT index_json FROM projects WHERE id = ?').get(pid)) as
    { index_json: string | null } | undefined
  const raw = json<RawIndex | null>(fresh?.index_json, null)
  if (!raw) return { skipped: 'no index' }
  raw.frames = notes
  raw.frameStep = step
  await db.prepare('UPDATE projects SET index_json = ? WHERE id = ?').run(JSON.stringify(raw), pid)
  emit(pid, { type: 'frames', frames: notes, step })
  return { frames: notes.length, step }
})

onFinalFailure(j => {
  if (j.type === 'ingest' && j.project_id) void setProject(j.project_id, { status: 'failed', error: j.error })
})

/** The sample project has no real footage; generate a test-pattern video with a running clock so renders are checkable. */
register('demo-footage', async ({ payload, progress }) => {
  const pid: string = payload.projectId
  const p = (await db.prepare('SELECT * FROM projects WHERE id = ?').get(pid)) as ProjectRow | undefined
  if (!p) return
  const asset = json<Asset>(p.asset_json, { fileName: 'sample' })
  const out = path.join(ensure(dirs.project(pid)), 'demo-footage.mp4')
  const d = (p.duration / 1000).toFixed(2)
  await run(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `testsrc2=size=1280x720:rate=30:duration=${d}`,
      '-f',
      'lavfi',
      '-i',
      `aevalsrc='0.15*sin(2*PI*220*t)*lt(mod(t,4),3)':s=48000:d=${d}`,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '30',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      '-progress',
      'pipe:1',
      '-nostats',
      out,
    ],
    { durationMs: p.duration, onProgress: f => progress(f, 'demo footage') },
  )
  asset.demoFootage = out
  asset.hasAudio = true
  await setProject(pid, { asset_json: JSON.stringify(asset) })
})
