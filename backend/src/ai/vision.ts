// What's on screen. Frames are sampled evenly through the recording, sent to Gemini (which can read
// images) in small batches, and come back as one short description each. The descriptions go into the
// media index next to the transcript, so search, the edit agent and B-roll placement can use what is
// visible, not only what is said. Thumbnails are kept so search results can show the frame.
import fs from 'node:fs'
import path from 'node:path'
import { chatJSON, LlmError } from './llm'
import { config, llmBackups } from '../config'
import { run } from '../media/ffmpeg'

import type { FrameNote } from '../../../shared/visual'
export type { FrameNote }
export const visionOn = () => config.llm.id === 'gemini' || llmBackups.some(p => p.id === 'gemini')

/** One frame every few seconds: every 4 s for short videos, spread to at most ~240 frames for long ones. */
export const frameStep = (durationMs: number) => Math.max(4000, Math.ceil(durationMs / 240 / 1000) * 1000)

/** Extract the sample frames as small JPEGs (f_00001.jpg = t 0, f_00002.jpg = t step, ...). */
export async function sampleFrames(src: string, durationMs: number, dir: string, signal?: AbortSignal) {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  const step = frameStep(durationMs)
  await run(
    'ffmpeg',
    [
      '-y',
      '-i',
      src,
      '-an',
      '-vf',
      `fps=1000/${step},scale=384:-2`,
      '-q:v',
      '6',
      path.join(dir, 'f_%05d.jpg'),
    ],
    { signal },
  )
  return {
    step,
    files: fs
      .readdirSync(dir)
      .filter(f => /^f_\d+\.jpg$/.test(f))
      .sort(),
  }
}

const SYSTEM = `You describe frames from a video for a video editor's search index. For each numbered frame write one plain sentence of at most 22 words: who is visible and what they are doing (looking at camera, looking away, laughing, holding an object), the setting, the shot type (close-up, wide, screen recording, slide), and any readable text on screen. Do not guess names. Reply with JSON only: {"frames": [{"n": 1, "text": "..."}]}`

/** Describe the frames in batches. Returns notes in time order; frames that fail are skipped, not fatal. */
export async function describeFrames(
  dir: string,
  files: string[],
  step: number,
  onProgress: (p: number) => void = () => {},
  signal?: AbortSignal,
): Promise<FrameNote[]> {
  const out: FrameNote[] = []
  const BATCH = 8
  for (let i = 0; i < files.length; i += BATCH) {
    if (signal?.aborted) break
    const batch = files.slice(i, i + BATCH)
    const parts: any[] = [{ type: 'text', text: `${batch.length} frames, in order. Describe each.` }]
    batch.forEach((f, k) => {
      parts.push({ type: 'text', text: `Frame ${k + 1} (at ${fmt((i + k) * step)}):` })
      parts.push({
        type: 'image_url',
        image_url: { url: 'data:image/jpeg;base64,' + fs.readFileSync(path.join(dir, f)).toString('base64') },
      })
    })
    try {
      const r = await chatJSON(
        [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: parts },
        ],
        { vision: true, maxTokens: 2048 },
      )
      for (const x of Array.isArray(r.data?.frames) ? r.data.frames : []) {
        const n = Number(x?.n)
        const text = String(x?.text ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 220)
        if (n >= 1 && n <= batch.length && text) out.push({ t: (i + n - 1) * step, text })
      }
    } catch (e) {
      if (e instanceof LlmError && e.kind === 'auth') throw e
      console.warn(`[vision] frames ${i + 1}–${i + batch.length} skipped: ${(e as Error).message}`)
    }
    onProgress(Math.min(1, (i + BATCH) / files.length))
  }
  return out.sort((a, b) => a.t - b.t)
}
const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
