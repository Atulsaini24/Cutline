// Server-side render: the timeline is compiled into segments rendered in parallel by a worker pool,
// then joined with the concat demuxer. Failed segments retry on their own. Captions are burned in last.
import fs from 'node:fs'
import path from 'node:path'
import { config } from '../config'
import { db, json, now, type Asset, type ProjectRow } from '../db'
import { emit } from '../realtime'
import { dirs, ensure, extraAudioFile } from '../storage'
import { forgetLater, pushFile } from '../cloud'
import { loudness, motionTrack, probe, run } from '../media/ffmpeg'
import { register, onFinalFailure, onCancel } from './queue'
import { buildIndex } from '../../../shared/analysis'
import { BROLL_LIBRARY } from '../../../shared/sample'
import { fetchStock, stockFile } from '../media/stock'
import {
  captionCues,
  lookInfo,
  resolveLook,
  seamTransitions,
  transitionInfo,
  type CapFont,
  type CaptionLook,
  type TextOverlay,
} from '../../../shared/fx'
import {
  capEdits,
  keptIn,
  replay,
  seqDur,
  srcToTl,
  windowRanges,
  type OpRecord,
} from '../../../shared/timeline'
import type { Range } from '../../../shared/types'
import type { MediaIndex, RawIndex } from '../../../shared/types'
import { focusFor } from '../../../shared/reframe'
import { rowToOp } from '../ops'
import { translateLines } from '../ai/translate'
import { QuotaError, speak } from '../ai/tts'
import { angleFile } from './angle'
import { camAt, camBreaks } from '../../../shared/multicam'

export interface RenderRow {
  id: string
  project_id: string
  user_id: string
  target: string
  title: string
  kind: string
  version: number
  status: string
  progress: number
  segments_total: number
  segments_done: number
  file_path: string | null
  size: number | null
  duration: number | null
  note: string | null
  error: string | null
  created_at: number
  options?: string | null
}
export interface RenderOptions {
  resolution: '720' | '1080' | '2160' | 'source'
  cleanAudio: boolean
  /** a dubbed version: translated, spoken by a synthetic voice */ dub?: { lang: string; voice: string }
  /** only this stretch of the timeline (ms): an exact preview of one moment */ window?: {
    a: number
    b: number
  }
}
export const DEFAULT_RENDER_OPTIONS: RenderOptions = { resolution: '1080', cleanAudio: false }
export const renderOptions = (r: Pick<RenderRow, 'options'>): RenderOptions => ({
  ...DEFAULT_RENDER_OPTIONS,
  ...json<Partial<RenderOptions>>(r.options ?? null, {}),
})
export const expiresAt = (r: Pick<RenderRow, 'created_at'>) => r.created_at + config.renderTtlDays * 86400_000
export const publicRender = (r: RenderRow) => ({
  id: r.id,
  projectId: r.project_id,
  target: r.target,
  title: r.title,
  kind: r.kind,
  version: r.version,
  status: r.status,
  progress: r.progress,
  segmentsTotal: r.segments_total,
  segmentsDone: r.segments_done,
  size: r.size,
  duration: r.duration,
  note: r.note,
  error: r.error,
  createdAt: r.created_at,
  options: renderOptions(r),
  expiresAt: r.status === 'ready' ? expiresAt(r) : null,
})
export const update = async (rid: string, f: Record<string, unknown>) => {
  await db
    .prepare(
      `UPDATE renders SET ${Object.keys(f)
        .map(k => `${k} = @${k}`)
        .join(', ')}, updated_at = @u WHERE id = @id`,
    )
    .run({ ...f, u: now(), id: rid })
  const r = (await db.prepare('SELECT * FROM renders WHERE id = ?').get(rid)) as RenderRow
  if (r) emit(r.project_id, { type: 'render', render: publicRender(r) })
}

const assTime = (ms: number) => {
  const cs = Math.round(ms / 10)
  const h = Math.floor(cs / 360000),
    m = Math.floor(cs / 6000) % 60,
    s = Math.floor(cs / 100) % 60,
    c = cs % 100
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`
}
const assEsc = (t: string) => t.replace(/[{}\\]/g, '').replace(/\n/g, ' ')
/** #RRGGBB to ASS &HAABBGGRR. */
const assCol = (hex: string, alpha = 0) =>
  `&H${alpha.toString(16).padStart(2, '0').toUpperCase()}${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase()
// the same faces the preview draws with (backend/assets/fonts, SIL Open Font License); DejaVu is the fallback
// The third number turns a browser font size (the em) into an ASS one: libass sizes text by the font's
// Windows line height (usWinAscent + usWinDescent), so the same number would come out smaller than in the preview.
const ASS_FONT: Record<CapFont, [string, number, number]> = {
  sans: ['Geist', 0, 1.35],
  display: ['Bricolage Grotesque', 0, 1.56],
  impact: ['Anton', 0, 1.733],
  serif: ['Instrument Serif', 0, 1.3],
  mono: ['DejaVu Sans Mono', 0, 1],
}
/** The fonts folder as the subtitles filter can read it from the render folder: a relative path (no drive colon to escape),
    or a copy inside the render folder when storage sits on another drive. */
function fontsFor(dir: string): string | null {
  const FONTS_DIR = path.resolve(import.meta.dirname, '../../assets/fonts')
  if (!fs.existsSync(FONTS_DIR)) return null
  const rel = path.relative(dir, FONTS_DIR).split(path.sep).join('/')
  if (!/[:'\\,\[\];]/.test(rel)) return rel
  const local = ensure(path.join(dir, 'fonts'))
  for (const f of fs.readdirSync(FONTS_DIR))
    if (f.endsWith('.ttf')) fs.copyFileSync(path.join(FONTS_DIR, f), path.join(local, f))
  return 'fonts'
}
type AssLine = {
  a: number
  b: number
  style: string
  text: string
  head?: (starts: boolean, ends: boolean) => string
}
/** Captions and text on screen as ASS subtitles, in output-timeline ms. Matches the preview (frontend/src/lib/fxdraw.ts). */
export function buildAss(
  ix: MediaIndex | null,
  ranges: Range[],
  look: CaptionLook | null,
  vertical: boolean,
  edits: Record<number, string>,
  texts: TextOverlay[],
  tr?: Record<number, string> | null,
) {
  const W = vertical ? 1080 : 1920,
    H = vertical ? 1920 : 1080,
    u = H / 540
  const r = (x: number) => Math.round(x)
  const styles: string[] = []
  const style = (
    name: string,
    font: CapFont,
    size: number,
    prim: string,
    outCol: string,
    back: string,
    borderStyle: number,
    outline: number,
    shadow: number,
    align: number,
    ml: number,
    mv: number,
  ) => {
    const [fn, bold, k] = ASS_FONT[font]
    styles.push(
      `Style: ${name},${fn},${r(size * k)},${prim},${prim},${outCol},${back},${bold},0,0,0,100,100,0,0,${borderStyle},${r(outline)},${r(shadow)},${align},${r(ml)},${r(ml)},${r(mv)},1`,
    )
  }
  const lines: AssLine[] = []
  if (look && ix) {
    const SIZE = { S: 0.8, M: 1, L: 1.28 }
    const unit = u * (vertical ? 0.62 : 1)
    const px =
      (look.chunk ? 40 : look.font === 'serif' ? 30 : 25) * SIZE[look.size] * unit * (vertical ? 1.45 : 1)
    const outlined = look.font === 'display' || look.font === 'impact'
    const align = look.pos === 'top' ? 8 : look.pos === 'middle' ? 5 : 2
    const mv = look.pos === 'top' ? H * 0.13 : look.pos === 'middle' ? 0 : H * (1 - (vertical ? 0.74 : 0.885))
    style(
      'Cap',
      look.font,
      px,
      assCol(look.color),
      look.box ? assCol('#000000', 0x3a) : look.anim === 'glow' ? assCol(look.accent) : '&H00000000',
      '&H80000000',
      look.box ? 3 : 1,
      look.box ? px * 0.3 : outlined ? px * 0.1 : look.anim === 'glow' ? 3 : 2,
      look.box || outlined ? 0 : 2,
      align,
      W * 0.08,
      mv,
    )
    const acc = assCol(look.accent),
      col = assCol(look.color)
    for (const cue of captionCues(ix, ranges, look, edits, tr)) {
      const ws = cue.words.map(w => assEsc(w.text))
      if (look.anim === 'none' || look.anim === 'glow') {
        lines.push({
          a: cue.a,
          b: cue.b,
          style: 'Cap',
          text: (look.anim === 'glow' ? '{\\blur5}' : '') + ws.join(' '),
        })
        continue
      }
      cue.words.forEach((w, k) => {
        const a = k ? w.a : cue.a,
          b = k < cue.words.length - 1 ? cue.words[k + 1].a : cue.b
        if (b - a < 10) return
        const text =
          look.anim === 'highlight'
            ? ws
                .map((x, i) =>
                  i === k ? `{\\c${acc}\\fscx108\\fscy108}${x}{\\c${col}\\fscx100\\fscy100}` : x,
                )
                .join(' ')
            : look.anim === 'karaoke'
              ? `{\\c${acc}}${ws.slice(0, k + 1).join(' ')}{\\c${col}}${k < ws.length - 1 ? ' ' + ws.slice(k + 1).join(' ') : ''}`
              : ws.slice(0, k).join(' ') +
                (k ? ' ' : '') +
                `{\\c${acc}\\fscx132\\fscy132\\t(0,140,\\fscx100\\fscy100)}${ws[k]}`
        lines.push({ a, b, style: 'Cap', text })
      })
    }
  }
  if (texts.length) {
    style(
      'Title',
      'display',
      46 * u,
      '&H00FFFFFF',
      '&H00000000',
      '&H99000000',
      1,
      0,
      (3 * u) / 2,
      5,
      W * 0.07,
      0,
    )
    style(
      'Lower',
      'display',
      24 * u,
      '&H00FFFFFF',
      assCol('#080A0C', 0x38),
      '&H00000000',
      3,
      9 * u,
      0,
      1,
      W * 0.055 + 12 * u,
      H * 0.21 + 8 * u,
    )
    style(
      'Callout',
      'sans',
      19 * u,
      '&H000E0C0B',
      '&H00000000',
      '&H00000000',
      3,
      10 * u,
      0,
      8,
      W * 0.1,
      H * 0.08 + 6 * u,
    )
    style('Shape', 'sans', 10, '&H00FFFFFF', '&H00000000', '&H00000000', 1, 0, 0, 7, 0, 0)
    for (const o of texts) {
      const a = srcToTl(ranges, o.at)
      if (a >= seqDur(ranges)) continue
      const b = Math.min(seqDur(ranges), a + o.dur),
        accent = o.color ?? '#F7BE4A'
      const fad = (fi: number, fo: number) => (s: boolean, e: boolean) => `\\fad(${s ? fi : 0},${e ? fo : 0})`
      if (o.kind === 'title') {
        lines.push({
          a,
          b,
          style: 'Shape',
          text: `{\\an7\\pos(0,${r(H * 0.3)})\\p1\\1c&H000000&\\1a&HA0&\\bord0\\shad0}m 0 0 l ${W} 0 ${W} ${r(H * 0.4)} 0 ${r(H * 0.4)}{\\p0}`,
          head: (s, e) => `{${fad(350, 300)(s, e)}}`,
        })
        lines.push({
          a,
          b,
          style: 'Title',
          text: assEsc(o.text) + (o.sub ? `\\N{\\fs${r(17 * u)}\\b0\\c&HDDDDDD&}${assEsc(o.sub)}` : ''),
          head: (s, e) =>
            `{${fad(350, 300)(s, e)}${s ? '\\fscx92\\fscy92\\t(0,350,\\fscx100\\fscy100)' : ''}}`,
        })
      } else if (o.kind === 'lower') {
        const x0 = r(W * 0.055),
          y0 = r(H * 0.79),
          bh = r((o.sub ? 62 : 42) * u)
        lines.push({
          a,
          b,
          style: 'Shape',
          text: `{\\an7\\pos(${x0},${y0 - bh})\\p1\\1c${assCol(accent)}\\bord0\\shad0}m 0 0 l ${r(4 * u)} 0 ${r(4 * u)} ${bh} 0 ${bh}{\\p0}`,
          head: (s, e) => `{${fad(300, 300)(s, e)}}`,
        })
        lines.push({
          a,
          b,
          style: 'Lower',
          text: assEsc(o.text) + (o.sub ? `\\N{\\fs${r(14 * u)}\\c&HBFBFBF&\\b0}${assEsc(o.sub)}` : ''),
          head: (s, e) => `{${fad(300, 300)(s, e)}}`,
        })
      } else {
        lines.push({
          a,
          b,
          style: 'Callout',
          text: `{\\3c${assCol(accent)}}` + assEsc(o.text),
          head: (s, e) =>
            `{${fad(200, 250)(s, e)}${s ? '\\fscx118\\fscy118\\t(0,260,\\fscx100\\fscy100)' : ''}}`,
        })
      }
    }
  }
  const head =
    `[Script Info]\nScriptType: v4.00+\nPlayResX: ${W}\nPlayResY: ${H}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n` +
    styles.join('\n') +
    `\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`
  return { head, lines }
}
/** The events that fall inside one segment, shifted so the segment starts at zero. Animations only play where an event really starts or ends. */
export const segmentAss = (ass: ReturnType<typeof buildAss>, from: number, to: number) =>
  ass.head +
  ass.lines
    .filter(l => l.b > from && l.a < to)
    .map(
      l =>
        `Dialogue: ${l.style === 'Shape' ? 0 : 1},${assTime(Math.max(0, l.a - from))},${assTime(Math.min(to, l.b) - from)},${l.style},,0,0,0,,${l.head ? l.head(l.a >= from, l.b <= to) : ''}${l.text}`,
    )
    .join('\n') +
  '\n'

async function pool<T>(items: T[], n: number, signal: AbortSignal, fn: (x: T, i: number) => Promise<void>) {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length && !signal.aborted) {
        const i = next++
        await fn(items[i], i)
      }
    }),
  )
}
const pad = (i: number) => String(i).padStart(4, '0')
/** The built-in music beds (frontend/public/media in development, the built site in production). */
function musicFile(id: string) {
  for (const d of ['../../../frontend/public/media', '../../../frontend/dist/media']) {
    const f = path.resolve(import.meta.dirname, d, `music-${id}.m4a`)
    if (fs.existsSync(f)) return f
  }
  return null
}
/** The footage for a B-roll asset: a built-in clip, or a stock clip fetched into storage. */
function brollFile(asset: string) {
  const lib = BROLL_LIBRARY.find(x => x.id === asset)
  if (lib)
    for (const d of ['../../../frontend/public/media', '../../../frontend/dist/media']) {
      const f = path.resolve(import.meta.dirname, d, `${lib.clip}.mp4`)
      if (fs.existsSync(f)) return f
    }
  const stock = stockFile(asset)
  return stock && fs.existsSync(stock) ? stock : null
}
/** One gain for the whole render (aiming at -14 LUFS, the level YouTube and Shorts normalise to). */
const gainFor = (lufs: number | null | undefined) =>
  lufs == null ? 0 : Math.max(-12, Math.min(18, -14 - lufs))

register('render', async ({ payload, progress, signal }) => {
  const r = (await db.prepare('SELECT * FROM renders WHERE id = ?').get(payload.renderId)) as
    RenderRow | undefined
  if (!r) return { skipped: 'render deleted' }
  if (r.status === 'canceled') return { skipped: 'canceled' }
  const p = (await db.prepare('SELECT * FROM projects WHERE id = ?').get(r.project_id)) as
    ProjectRow | undefined
  if (!p) return { skipped: 'project deleted' }
  const opts = renderOptions(r)
  const asset = json<Asset>(p.asset_json, { fileName: '' })
  const raw = json<RawIndex | null>(p.index_json, null)
  // the original; if it is gone (too big to keep in Cloudinary, and the disk was wiped), the preview copy, so the
  // export still works at a lower quality
  const preferred = asset.original ?? asset.demoFootage ?? asset.proxy
  const fromProxy = !!(
    asset.original &&
    !fs.existsSync(asset.original) &&
    asset.proxy &&
    fs.existsSync(asset.proxy)
  )
  const src = fromProxy ? asset.proxy : preferred
  if (!src || !fs.existsSync(src))
    throw new Error(
      asset.synthetic
        ? 'Demo footage is still being generated. Try again in a moment.'
        : 'The source file is missing.',
    )
  const ops = (
    (await db
      .prepare('SELECT * FROM ops WHERE project_id = ? AND version <= ? ORDER BY version')
      .all(p.id, r.version)) as any[]
  ).map(rowToOp) as OpRecord[]
  const { state } = replay(ops, ops.length, p.duration)
  const vertical = r.kind === 'short'
  const full = r.target === 'main' ? state.v1 : state.shorts.find(s => s.id === r.target)?.ranges
  const ranges = full && opts.window ? windowRanges(full, opts.window.a, opts.window.b) : full
  if (!ranges?.length) throw new Error('Nothing to render: the sequence is empty.')
  // split long ranges so the work spreads across workers
  // multi-cam: a segment also ends wherever the camera on screen changes, so each segment has one picture source
  const breaks = camBreaks(state.cams)
  const segs: (Range & { k: number; first: boolean })[] = []
  ranges.forEach((iv, k) => {
    const stops = [...breaks.filter(b => b > iv.s + 100 && b < iv.e - 100), iv.e]
    let a = iv.s
    for (const stop of stops) {
      if (stop - a < 100) continue
      while (a < stop) {
        const e = stop - a < 15100 ? stop : a + 15000
        segs.push({ s: a, e, k, first: a === iv.s })
        a = e
      }
    }
  })
  const angleSrc = (ms: number) => {
    const a = camAt(state.cams, ms)
    const f = a ? angleFile(p.id, a.id, 'original') : null
    return a && f ? { file: f, ss: (ms - a.offset) / 1000, name: a.name } : null
  }
  const camsUsed = segs.some(sg => angleSrc(sg.s + 1))
  const dir = ensure(path.join(dirs.renders(p.id), r.id))
  await update(r.id, {
    status: 'rendering',
    segments_total: segs.length,
    segments_done: 0,
    progress: 0,
    error: null,
  })

  const hasVideo = asset.hasVideo !== false
  const hasAudio = asset.hasAudio !== false
  const H = opts.resolution === 'source' ? 0 : Number(opts.resolution)
  const [vw, vh] = vertical ? (H && H < 1080 ? [720, 1280] : [1080, 1920]) : [0, 0]
  // video chain: crop to 9:16 for Shorts, otherwise scale down (never up) to the chosen height
  // older uploads have no motion track yet: work it out once from the proxy and keep it
  if (vertical && raw && !raw.focus && hasVideo && asset.proxy && fs.existsSync(asset.proxy)) {
    raw.focus = await motionTrack(asset.proxy, signal).catch(() => undefined)
    if (raw.focus)
      await db.prepare('UPDATE projects SET index_json = ? WHERE id = ?').run(JSON.stringify(raw), p.id)
  }
  // Shorts follow the action: each clip gets one steady crop centred where the motion is (see shared/reframe.ts)
  const cxOf = ranges.map(iv => (vertical ? focusFor(raw?.focus, iv.s, iv.e) : 0.5))
  const reframed = cxOf.filter(c => c !== 0.5).length
  const vchainFor = (k: number) =>
    vertical
      ? `crop='min(iw,ih*9/16)':'min(ih,iw*16/9)':'max(0,min(iw-ow,iw*${(cxOf[k] ?? 0.5).toFixed(3)}-ow/2))':'(ih-oh)/2',scale=${vw}:${vh},setsar=1`
      : vchain
  const vchainBase = vertical
    ? ''
    : H
      ? `scale=-2:'min(${H},ih)',setsar=1`
      : 'scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1'
  let vchain = vchainBase
  // audio-only uploads (podcasts) get a waveform picture so the export is still a video
  const waveSize = vertical ? `${vw}x${vh}` : `${H ? Math.round((H * 16) / 9 / 2) * 2 : 1920}x${H || 1080}`
  const mix = state.audio ?? { studio: false, music: null, musicVol: 0.5 }
  const studio = (opts.cleanAudio || mix.studio) && hasAudio
  const music = hasAudio && mix.music ? musicFile(mix.music) : null
  let gain = 0
  if (studio) {
    const lufs =
      asset.loudness ??
      (await loudness(asset.audio && fs.existsSync(asset.audio) ? asset.audio : src, signal).catch(
        () => null,
      ))
    gain = gainFor(lufs)
  }
  const ix = raw && raw.source !== 'segments' ? buildIndex(raw) : null
  const capLook =
    (state.cap.on || vertical) && ix ? resolveLook(state.cap.style, state.cap.look, vertical) : null
  const texts = vertical ? [] : (state.texts ?? [])
  // Dubbed version: every line still on the timeline is translated, spoken, and fitted into its slot
  const dub = opts.dub ?? null
  let dubLines: Record<number, string> | null = null
  let dubSents: { i: number; a: number; b: number; text: string }[] = []
  if (dub) {
    if (!ix) throw new Error('Dubbing needs a word transcript of this video.')
    progress(0.01, 'translating for the dub')
    dubSents = ix.sentences
      .flatMap(se => {
        const kept = se.w.filter(w => keptIn(ranges, (w.s + w.e) / 2) && !w.filler && w.text !== '(speech)')
        if (!kept.length) return []
        return [
          {
            i: se.i,
            a: srcToTl(ranges, kept[0].s),
            b: srcToTl(ranges, kept[kept.length - 1].e - 1),
            text: capEdits(state, ix.sentences)[se.i] ?? kept.map(w => w.text).join(' '),
          },
        ]
      })
      .sort((x, y) => x.a - y.a)
    if (!dubSents.length) throw new Error('There are no spoken lines left to dub.')
    if (dubSents.length > 400) throw new Error('This edit has over 400 lines. Dub a shorter edit or a Short.')
    const tr = state.cap.tr
    dubLines =
      tr && tr.lang.toLowerCase() === dub.lang.toLowerCase()
        ? tr.lines
        : (
            await translateLines(
              dub.lang,
              dubSents.map(x => ({ i: x.i, text: x.text })),
              'dub',
            )
          ).lines
  }
  const ass =
    capLook || texts.length
      ? buildAss(
          ix,
          ranges,
          capLook,
          vertical,
          ix ? capEdits(state, ix.sentences) : state.cap.edits,
          texts,
          dub ? dubLines : state.cap.tr?.lines,
        )
      : null
  // colour look and transitions
  const grade = lookInfo(state.fx?.look)
  const lookChain = grade
    ? ',' +
      grade.ff +
      ('bars' in grade && grade.bars && !vertical
        ? ',drawbox=x=0:y=0:w=iw:h=ih*0.1:color=black:t=fill,drawbox=x=0:y=ih*0.9:w=iw:h=ih*0.1:color=black:t=fill'
        : '')
    : ''
  const seams = new Map(seamTransitions(ranges, state.fx).map(sm => [sm.k, sm]))
  let transOn = hasVideo
  // a stock clip this server doesn't have (a new server, or a wiped disk) is downloaded again from Pexels
  if (!vertical)
    for (const b of state.broll ?? []) {
      const f = stockFile(b.asset)
      if (f && !fs.existsSync(f)) await fetchStock(b.asset).catch(() => {})
    }
  // B-roll windows on the output timeline (the main edit only: Shorts are reframed close-ups)
  const brollWins = vertical
    ? []
    : (state.broll ?? []).flatMap(b => {
        const file = brollFile(b.asset)
        if (!file) return []
        const a = srcToTl(ranges, b.anchor)
        return a < seqDur(ranges) ? [{ a, b: Math.min(seqDur(ranges), a + b.dur), file }] : []
      })
  let brollUsed = 0
  // the size of the main picture after scaling, so B-roll can be cropped to cover it exactly
  let outW = 1920,
    outH = 1080
  if (brollWins.length || (camsUsed && !vertical)) {
    const sw = asset.width || (await probe(src)).width,
      sh = asset.height || (await probe(src)).height
    outH = H ? Math.min(H, sh) : sh
    outH -= outH % 2
    outW = Math.round((sw * outH) / sh / 2) * 2
  }
  // cameras can differ in size: every segment is scaled and cropped to the main recording's output size
  if (camsUsed && !vertical)
    vchain = `scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},setsar=1`
  let burn = !!ass
  let note: string | null = fromProxy
    ? 'Made from the preview copy (540p): the original upload is no longer on the server. Upload it again for full quality.'
    : null
  const dubbed =
    dub && dubLines
      ? await buildDub(
          dubSents,
          dubLines,
          dub.voice,
          seqDur(ranges),
          dir,
          path.join(dirs.project(p.id), 'tts'),
          signal,
          (f, wait) =>
            progress(
              0.02 + f * 0.25,
              wait ? `waiting for speech quota (${Math.ceil(wait / 1000)} s)` : 'speaking the dub',
            ),
        )
      : null
  const fontsdir = ass ? fontsFor(dir) : null
  // a clip played faster or slower: its segments last (source length / speed) on the output
  const spOf = (k: number) => ranges[k].speed ?? 1
  const offsets: number[] = []
  {
    let acc = 0
    for (const sg of segs) {
      offsets.push(acc)
      acc += (sg.e - sg.s) / spOf(sg.k)
    }
  }
  // Resume: if this render was interrupted (a worker died or restarted), segments already finished with the
  // same plan are kept, so the retry only renders what is left. Each finished segment leaves a .ok marker.
  const plan = JSON.stringify({ segs, opts, v: r.version, cams: state.cams ?? null })
  const planFile = path.join(dir, 'plan.json')
  if (!fs.existsSync(planFile) || fs.readFileSync(planFile, 'utf8') !== plan) {
    for (const f of fs.readdirSync(dir))
      if (/^seg\d+\.(mp4|ok)$/.test(f)) fs.rmSync(path.join(dir, f), { force: true })
    fs.writeFileSync(planFile, plan)
  }
  const reused = segs.filter((_, i) => fs.existsSync(path.join(dir, `seg${pad(i)}.ok`))).length
  if (reused) {
    progress((reused / segs.length) * 0.9, `resuming: ${reused}/${segs.length} segments already done`)
    await update(r.id, { segments_done: reused })
  }
  let done = reused
  await pool(segs, config.renderWorkers, signal, async (sg, i) => {
    const d = (sg.e - sg.s) / 1000
    const out = `seg${pad(i)}.mp4`
    const sp = spOf(sg.k)
    const od = d / sp
    const tempo = sp !== 1 ? `atempo=${sp},` : ''
    if (fs.existsSync(path.join(dir, `seg${pad(i)}.ok`)) && fs.existsSync(path.join(dir, out))) return
    const subs = `subs${pad(i)}.ass`
    if (ass) fs.writeFileSync(path.join(dir, subs), segmentAss(ass, offsets[i], offsets[i] + od * 1000))
    const fades = `${tempo}afade=t=in:d=0.012,afade=t=out:st=${Math.max(0, od - 0.012).toFixed(3)}:d=0.012`
    // Studio sound: rumble and hiss out, less boxiness, more presence, even dynamics, then levelled
    const achain = studio
      ? `${tempo}highpass=f=80,afftdn=nf=-25,equalizer=f=250:t=q:w=1:g=-2.5,equalizer=f=3500:t=q:w=1.2:g=3,acompressor=threshold=-22dB:ratio=3:attack=5:release=150:makeup=2,volume=${gain.toFixed(2)}dB,alimiter=limit=0.89,${fades.slice(tempo.length)}`
      : fades
    const aout = hasAudio ? ['-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '160k'] : ['-an']
    for (let attempt = 1; ; attempt++) {
      const sub = burn ? `,subtitles=${subs}${fontsdir ? `:fontsdir=${fontsdir}` : ''}` : ''
      let args: string[]
      // transitions only between clips at normal speed
      const seam =
        transOn && sg.first && sp === 1 && (sg.k === 0 || spOf(sg.k - 1) === 1) ? seams.get(sg.k) : undefined
      if (hasVideo) {
        // one filter graph per segment: the shot, a transition in from the shot before, B-roll on top, then captions
        const prepFor = (k: number) => `${vchainFor(k)}${lookChain},fps=30,format=yuv420p,settb=1/30`
        const prep = prepFor(sg.k)
        const inputs = ['-ss', (sg.s / 1000).toFixed(3), '-t', d.toFixed(3), '-i', src]
        // the picture comes from the camera on screen; the sound always from the main recording (input 0)
        let n = 1,
          vin = 0
        const cam = angleSrc(sg.s + 1)
        if (cam) {
          inputs.push('-ss', Math.max(0, cam.ss).toFixed(3), '-t', d.toFixed(3), '-i', cam.file)
          vin = n++
        }
        const g: string[] = [
          `[${vin}:v]${prep},setpts=${sp !== 1 ? `(PTS-STARTPTS)/${sp}` : 'PTS-STARTPTS'}[m0]`,
        ]
        let cur = 'm0'
        if (seam) {
          const D = Math.min(seam.ms, sg.e - sg.s - 100) / 1000,
            prevEnd = ranges[sg.k - 1].e / 1000
          const prevCam = angleSrc(ranges[sg.k - 1].e - 1)
          if (prevCam)
            inputs.push('-ss', Math.max(0, prevCam.ss - 0.2).toFixed(3), '-t', '0.2', '-i', prevCam.file)
          else inputs.push('-ss', Math.max(0, prevEnd - 0.2).toFixed(3), '-t', '0.2', '-i', src)
          g.push(
            `[${n}:v]${prepFor(sg.k - 1)},reverse,trim=end_frame=1,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${(D + 0.1).toFixed(3)}[pa]`,
            `[pa][${cur}]xfade=transition=${transitionInfo(seam.kind)!.xfade}:duration=${D.toFixed(3)}:offset=0[mx]`,
          )
          cur = 'mx'
          n++
        }
        // B-roll that falls inside this segment, scaled to cover the frame and laid over its window
        const segFrom = offsets[i],
          segTo = offsets[i] + od * 1000
        for (const b of brollWins) {
          const from = Math.max(b.a, segFrom),
            to = Math.min(b.b, segTo)
          if (to - from < 40) continue
          const inner = (from - b.a) / 1000,
            at = (from - segFrom) / 1000,
            len = (to - from) / 1000
          inputs.push('-stream_loop', '-1', '-ss', inner.toFixed(3), '-t', len.toFixed(3), '-i', b.file)
          g.push(
            `[${n}:v]${lookChain ? lookChain.slice(1) + ',' : ''}fps=30,format=yuv420p,setsar=1,setpts=PTS-STARTPTS+${at.toFixed(3)}/TB[b${n}]`,
            `[b${n}]scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},setsar=1[bs${n}]`,
            `[${cur}][bs${n}]overlay=x=0:y=0:eof_action=pass:enable='between(t,${at.toFixed(3)},${(at + len).toFixed(3)})'[o${n}]`,
          )
          cur = `o${n}`
          n++
          brollUsed++
        }
        g.push(`[${cur}]null${sub}[v]`)
        if (hasAudio) g.push(`[0:a]${achain}[au]`)
        args = [
          '-y',
          ...inputs,
          '-filter_complex',
          g.join(';'),
          '-map',
          '[v]',
          ...(hasAudio ? ['-map', '[au]'] : []),
          '-r',
          '30',
          '-t',
          od.toFixed(3),
        ]
      } else {
        args = [
          '-y',
          '-ss',
          (sg.s / 1000).toFixed(3),
          '-t',
          d.toFixed(3),
          '-i',
          src,
          '-t',
          od.toFixed(3),
          '-filter_complex',
          `[0:a]${tempo}asplit[a1][a2];[a1]showwaves=s=${waveSize}:mode=cline:rate=30:colors=0xF7BE4A,format=yuv420p${sub}[v];[a2]${achain.replace(tempo, '')}[a]`,
          '-map',
          '[v]',
          '-map',
          '[a]',
        ]
      }
      args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', ...aout, out)
      try {
        await run('ffmpeg', args, { cwd: dir, signal })
        break
      } catch (e) {
        if (signal.aborted) throw e
        // if caption burn-in is what failed (missing fonts), carry on without it
        if (burn && /subtitles|libass|Fontconfig|font/i.test((e as Error).message)) {
          burn = false
          note =
            'Captions could not be burned in on this machine (no fonts found); the video has no captions.'
          continue
        }
        // an ffmpeg without a transition effect still renders, with plain cuts
        if (seam && /xfade|No such filter|Option not found/i.test((e as Error).message)) {
          transOn = false
          note = 'Transitions are not supported by this ffmpeg build; plain cuts were used.'
          continue
        }
        if (attempt >= 3) throw new Error(`Segment ${i + 1} failed 3 times: ${(e as Error).message}`)
      }
    }
    fs.writeFileSync(path.join(dir, `seg${pad(i)}.ok`), '')
    done++
    await update(r.id, { segments_done: done, progress: (done / segs.length) * 0.9 })
    progress((done / segs.length) * 0.9, `segment ${done}/${segs.length}`)
  })
  if (signal.aborted) throw new Error('Cancelled.')
  fs.writeFileSync(path.join(dir, 'list.txt'), segs.map((_, i) => `file 'seg${pad(i)}.mp4'`).join('\n'))
  const safe = (
    r.title
      .replace(/[^\w\- ]+/g, '')
      .trim()
      .slice(0, 50) || 'render'
  ).replace(/\s+/g, '-')
  const finalName = `${safe}-${r.id.slice(-6)}.mp4`
  // the extra audio track: each clip starts where its anchor plays, at its own volume
  const total = seqDur(ranges)
  const extras = vertical
    ? []
    : (state.audioClips ?? []).flatMap(c => {
        const f = extraAudioFile(p.id, c.asset)
        if (!f || !keptIn(ranges, c.anchor)) return []
        const at = srcToTl(ranges, c.anchor)
        return at < total ? [{ f, at, vol: c.vol }] : []
      })
  const post = !!music || extras.length > 0 || !!dubbed
  await run(
    'ffmpeg',
    [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      'list.txt',
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      post ? 'joined.mp4' : finalName,
    ],
    { cwd: dir, signal },
  )
  if (post) {
    progress(0.95, 'mixing audio')
    const len = total / 1000
    const inputs = ['-i', 'joined.mp4']
    const f: string[] = []
    let n = 1
    let voice = '[0:a]'
    if (!hasAudio) {
      inputs.push('-f', 'lavfi', '-t', len.toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo')
      voice = `[${n++}:a]`
    }
    if (dubbed) {
      // the dub replaces the voice; the original stays faintly underneath, so the room and laughs remain
      inputs.push('-i', dubbed.file)
      f.push(
        `${voice}volume=0.12[orig]`,
        `[${n}:a]aformat=sample_rates=48000:channel_layouts=stereo[dubv]`,
        `[orig][dubv]amix=inputs=2:duration=first:normalize=0[vd]`,
      )
      voice = '[vd]'
      n++
    }
    if (music) {
      // music bed under the whole edit, pushed down whenever someone speaks (sidechain), faded in and out
      const vol = (0.12 + 0.5 * mix.musicVol).toFixed(3)
      // a preview of a later moment hears the music from where it would be by then
      const seek = opts.window
        ? (opts.window.a / 1000) % Math.max(1, (await probe(music)).duration / 1000)
        : 0
      inputs.push('-stream_loop', '-1', ...(seek > 0.05 ? ['-ss', seek.toFixed(2)] : []), '-i', music)
      f.push(
        `${voice}asplit=2[sc][dry]`,
        `[${n}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${vol},afade=t=in:d=1.5,afade=t=out:st=${Math.max(0, len - 2.5).toFixed(2)}:d=2.5[m]`,
        `[m][sc]sidechaincompress=threshold=0.035:ratio=6:attack=20:release=500[duck]`,
        `[dry][duck]amix=inputs=2:duration=first:normalize=0[vm]`,
      )
      voice = '[vm]'
      n++
    }
    const xs = extras.map((x, j) => {
      inputs.push('-i', x.f)
      const ms = Math.round(x.at)
      f.push(
        `[${n++}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${x.vol.toFixed(2)},adelay=${ms}|${ms}[x${j}]`,
      )
      return `[x${j}]`
    })
    f.push(
      `${voice}${xs.join('')}amix=inputs=${1 + xs.length}:duration=first:normalize=0,alimiter=limit=0.95[a]`,
    )
    await run(
      'ffmpeg',
      [
        '-y',
        ...inputs,
        '-filter_complex',
        f.join(';'),
        '-map',
        '0:v',
        '-map',
        '[a]',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        '-t',
        len.toFixed(3),
        '-movflags',
        '+faststart',
        finalName,
      ],
      { cwd: dir, signal },
    )
    fs.rmSync(path.join(dir, 'joined.mp4'), { force: true })
  }
  const final = path.join(dir, finalName)
  segs.forEach((_, i) => {
    fs.rmSync(path.join(dir, `seg${pad(i)}.mp4`), { force: true })
    fs.rmSync(path.join(dir, `subs${pad(i)}.ass`), { force: true })
  })
  fs.rmSync(path.join(dir, 'list.txt'), { force: true })
  const info = await probe(final)
  if (studio)
    note = [note, `Studio sound: cleaned and levelled (${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB).`]
      .filter(Boolean)
      .join(' ')
  if (music) note = [note, 'Music bed mixed under the voice.'].filter(Boolean).join(' ')
  if (dubbed && dub)
    note = [
      note,
      `Dubbed into ${dub.lang} (${dubbed.lines} lines, voice ${dub.voice}${dubbed.tightened ? `; ${dubbed.tightened} spoken a little faster to fit` : ''}${dubbed.missing ? `; ${dubbed.missing} left untranslated` : ''}). The voice is synthetic.`,
    ]
      .filter(Boolean)
      .join(' ')
  if (dubbed) fs.rmSync(dubbed.file, { force: true })
  if (extras.length)
    note = [note, `${extras.length} extra audio clip${extras.length > 1 ? 's' : ''} mixed in.`]
      .filter(Boolean)
      .join(' ')
  const sped = ranges.filter(r => (r.speed ?? 1) !== 1).length
  if (sped) note = [note, `${sped} clip${sped > 1 ? 's' : ''} at a changed speed.`].filter(Boolean).join(' ')
  if (transOn && seams.size)
    note = [note, `${seams.size} transition${seams.size > 1 ? 's' : ''} rendered.`].filter(Boolean).join(' ')
  if (brollUsed) note = [note, 'B-roll laid over the edit.'].filter(Boolean).join(' ')
  if (camsUsed) {
    const n = new Set(segs.map(sg => angleSrc(sg.s + 1)?.name ?? 'main')).size
    note = [note, `Multi-cam: ${n} camera${n > 1 ? 's' : ''} used.`].filter(Boolean).join(' ')
  }
  if (grade) note = [note, `${grade.label} colour look applied.`].filter(Boolean).join(' ')
  if (reframed)
    note = [note, `Reframed ${reframed} clip${reframed > 1 ? 's' : ''} to follow the action.`]
      .filter(Boolean)
      .join(' ')
  // the lasting copy, before it is shown as ready (exact previews are throwaway)
  if (r.kind !== 'preview') await pushFile(final, p.id)
  await update(r.id, {
    status: 'ready',
    progress: 1,
    file_path: final,
    size: fs.statSync(final).size,
    duration: info.duration,
    note,
  })
  return { file: final, expected: seqDur(ranges), duration: info.duration }
})
onFinalFailure(j => {
  if (j.type === 'render')
    void update(json<any>(j.payload, {}).renderId, { status: 'failed', error: j.error }).catch(() => {})
})
onCancel(j => {
  if (j.type !== 'render') return
  const rid = json<any>(j.payload, {}).renderId
  void (async () => {
    const r = (await db.prepare('SELECT project_id FROM renders WHERE id = ?').get(rid)) as
      { project_id: string } | undefined
    if (r) {
      fs.rmSync(path.join(dirs.renders(r.project_id), rid), { recursive: true, force: true })
      forgetLater(path.join(dirs.renders(r.project_id), rid))
    }
    await update(rid, { status: 'canceled', error: null })
  })().catch(() => {})
})

/** Delete render files past their expiry, plus abandoned upload parts. Runs hourly. */
export async function sweepStorage() {
  const cutoff = now() - config.renderTtlDays * 86400_000
  const old = (await db
    .prepare("SELECT * FROM renders WHERE status = 'ready' AND created_at < ?")
    .all(cutoff)) as RenderRow[]
  for (const r of old) {
    fs.rmSync(path.join(dirs.renders(r.project_id), r.id), { recursive: true, force: true })
    forgetLater(path.join(dirs.renders(r.project_id), r.id))
    await db
      .prepare("UPDATE renders SET status = 'expired', file_path = NULL, updated_at = ? WHERE id = ?")
      .run(now(), r.id)
  }
  const stale = (await db
    .prepare("SELECT id FROM uploads WHERE status = 'open' AND created_at < ?")
    .all(now() - 3 * 86400_000)) as { id: string }[]
  for (const u of stale) {
    fs.rmSync(dirs.parts(u.id), { recursive: true, force: true })
    await db.prepare("UPDATE uploads SET status = 'expired' WHERE id = ?").run(u.id)
  }
  if (old.length || stale.length)
    console.log(`[sweep] removed ${old.length} expired render(s) and ${stale.length} abandoned upload(s)`)
  return { renders: old.length, uploads: stale.length }
}

/** The dub track: each translated line spoken, sped up a little if it runs long (at most 1.5x), and placed in
 *  its slot (from where the line starts to where the next one starts), all joined into one WAV. */
async function buildDub(
  sents: { i: number; a: number; text: string }[],
  lines: Record<number, string>,
  voice: string,
  total: number,
  dir: string,
  cache: string,
  signal: AbortSignal,
  onP: (f: number, waitMs?: number) => void,
) {
  const spoken: (string | null)[] = new Array(sents.length).fill(null)
  let got = 0
  try {
    await pool(sents, 2, signal, async (se, k) => {
      const t = lines[se.i]
      if (t) spoken[k] = await speak(t, voice, cache, signal, ms => onP(got / sents.length, ms))
      onP(++got / sents.length)
    })
  } catch (e) {
    if (e instanceof QuotaError) throw new Error(`${got} of ${sents.length} lines spoken. ${e.message}`)
    throw e
  }
  const parts: string[] = []
  let tightened = 0
  const silence = async (ms: number, name: string) => {
    const f = path.join(dir, name)
    await run(
      'ffmpeg',
      [
        '-y',
        '-f',
        'lavfi',
        '-t',
        (ms / 1000).toFixed(3),
        '-i',
        'anullsrc=r=48000:cl=stereo',
        '-c:a',
        'pcm_s16le',
        f,
      ],
      { signal },
    )
    return f
  }
  if (sents[0].a > 20) parts.push(await silence(sents[0].a, 'dub-lead.wav'))
  for (const [k, se] of sents.entries()) {
    const slot = (k + 1 < sents.length ? sents[k + 1].a : total) - se.a
    if (slot < 40) continue
    const out = path.join(dir, `dub${String(k).padStart(4, '0')}.wav`)
    const src = spoken[k]
    if (!src) {
      parts.push(await silence(slot, `dub${String(k).padStart(4, '0')}.wav`))
      continue
    }
    const d = (await probe(src)).duration
    const tempo = d > slot ? Math.min(1.5, d / slot) : 1
    if (tempo > 1.01) tightened++
    await run(
      'ffmpeg',
      [
        '-y',
        '-i',
        src,
        '-af',
        `${tempo > 1.01 ? `atempo=${tempo.toFixed(3)},` : ''}apad,atrim=0:${(slot / 1000).toFixed(3)},afade=t=out:st=${Math.max(0, slot / 1000 - 0.06).toFixed(3)}:d=0.06`,
        '-ar',
        '48000',
        '-ac',
        '2',
        '-c:a',
        'pcm_s16le',
        out,
      ],
      { signal },
    )
    parts.push(out)
  }
  fs.writeFileSync(path.join(dir, 'dub.txt'), parts.map(f => `file '${path.basename(f)}'`).join('\n'))
  const file = path.join(dir, 'dub.wav')
  await run('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', 'dub.txt', '-c', 'copy', file], {
    cwd: dir,
    signal,
  })
  parts.forEach(f => fs.rmSync(f, { force: true }))
  fs.rmSync(path.join(dir, 'dub.txt'), { force: true })
  return {
    file,
    lines: spoken.filter(Boolean).length,
    missing: sents.length - Object.keys(lines).filter(i => sents.some(x => x.i === Number(i))).length,
    tightened,
  }
}
