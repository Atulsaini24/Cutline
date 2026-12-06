// Measure a reference video's style (see shared/style.ts). The uploaded file is deleted as soon as it has been
// measured; only the numbers are kept, in the project's style.json.
import fs from 'node:fs'
import path from 'node:path'
import { dirs, ensure } from '../storage'
import { probe, run, scenes, silences, loudness } from '../media/ffmpeg'
import { register } from './queue'
import { emit } from '../realtime'
import { chatJSON } from '../ai/llm'
import { visionOn } from '../ai/vision'
import { LOOK_IDS } from '../../../shared/fx'
import type { StyleProfile } from '../../../shared/style'

export const styleFile = (pid: string) => path.join(dirs.project(pid), 'style.json')
const pct = (xs: number[], q: number) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))]
}

const LOOK_PROMPT = `You look at frames from a video to describe its editing style for another editor. Reply with JSON only:
{"captions": true|false (burned-in subtitles of the speech, not titles or logos), "capPos": "top"|"middle"|"bottom"|null, "capUpper": true|false (all capitals),
"capHighlight": true|false (one word coloured or emphasised differently), "look": one of ${JSON.stringify(['natural', ...LOOK_IDS])} (the closest colour grade), "notes": "<one short sentence on the visual style>"}`

register('style', async ({ payload, progress, signal }) => {
  const pid: string = payload.projectId
  const file: string = payload.file
  const name: string = payload.name
  try {
    if (!fs.existsSync(file)) throw new Error('The reference file is missing. Upload it again.')
    progress(0.05, 'reading the reference')
    const info = await probe(file)
    if (info.duration < 5000) throw new Error('The reference is shorter than 5 seconds.')
    progress(0.15, 'finding shot changes')
    const cuts = info.hasVideo ? await scenes(file) : []
    const pts = [0, ...cuts, info.duration]
    const shots = pts
      .slice(1)
      .map((t, i) => t - pts[i])
      .filter(x => x > 200)
    progress(0.45, 'measuring pauses')
    const sil = info.hasAudio ? await silences(file, -35, 0.25) : []
    const gaps = sil.map(x => x.e - x.s).filter(x => x < 10000)
    progress(0.6, 'measuring loudness')
    const lufs = info.hasAudio ? await loudness(file, signal).catch(() => null) : null
    let seen: StyleProfile['seen'] = null
    if (info.hasVideo && visionOn()) {
      progress(0.7, 'looking at frames')
      const dir = ensure(path.join(dirs.project(pid), 'style-frames'))
      const n = 6
      const files: string[] = []
      for (let k = 0; k < n; k++) {
        const f = path.join(dir, `s${k}.jpg`)
        await run(
          'ffmpeg',
          [
            '-y',
            '-ss',
            ((info.duration * (k + 0.5)) / n / 1000).toFixed(2),
            '-i',
            file,
            '-frames:v',
            '1',
            '-vf',
            'scale=512:-2',
            '-q:v',
            '5',
            f,
          ],
          { signal },
        )
        if (fs.existsSync(f)) files.push(f)
      }
      try {
        const r = await chatJSON(
          [
            { role: 'system', content: LOOK_PROMPT },
            {
              role: 'user',
              content: [
                { type: 'text', text: `${files.length} frames, in order:` },
                ...files.map(f => ({
                  type: 'image_url' as const,
                  image_url: { url: `data:image/jpeg;base64,${fs.readFileSync(f).toString('base64')}` },
                })),
              ],
            },
          ],
          { vision: true, maxTokens: 400 },
        )
        const d = r.data as any
        seen = {
          captions: !!d.captions,
          capPos: ['top', 'middle', 'bottom'].includes(d.capPos) ? d.capPos : null,
          capUpper: !!d.capUpper,
          capHighlight: !!d.capHighlight,
          look: ['natural', ...LOOK_IDS].includes(d.look) ? d.look : 'natural',
          notes: String(d.notes ?? '').slice(0, 200),
        }
      } catch (e) {
        console.warn('[style] frames not described:', (e as Error).message)
      }
      fs.rmSync(dir, { recursive: true, force: true })
    }
    const profile: StyleProfile = {
      name,
      duration: info.duration,
      cutsPerMin: Math.round((cuts.length / (info.duration / 60000)) * 10) / 10,
      medianShot: Math.round(pct(shots, 0.5)),
      silentShare: Math.round((sil.reduce((a, x) => a + x.e - x.s, 0) / info.duration) * 100) / 100,
      pauseP90: Math.round(pct(gaps, 0.9)),
      lufs,
      seen,
    }
    fs.writeFileSync(styleFile(pid), JSON.stringify(profile))
    progress(1, 'done')
    emit(pid, { type: 'style', profile })
    return profile
  } finally {
    fs.rmSync(file, { force: true })
  } // the reference itself is never kept
})
