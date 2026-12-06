// Line-by-line translation through the configured AI provider, shared by caption translation and dubbing.
import { config } from '../config'
import { chatJSON } from './llm'

export async function translateLines(
  lang: string,
  lines: { i: number; text: string }[],
  purpose: 'captions' | 'dub' = 'captions',
) {
  if (config.llm.id === 'none')
    throw Object.assign(new Error('Translation needs an AI provider. Add a free key in Settings.'), {
      status: 503,
    })
  const out: Record<number, string> = {}
  let provider = config.llm.id as string
  const style =
    purpose === 'dub'
      ? `You translate a video's spoken lines into ${lang} for a voice-over dub. Keep the meaning, tone and names. Each translation is spoken in the same time as the original, so keep it about as long as the original or shorter; never add explanations.`
      : `You translate video captions into ${lang}. Keep the meaning, tone and names; keep each line short and natural to read on screen.`
  for (let k = 0; k < lines.length; k += 120) {
    const batch = lines.slice(k, k + 120)
    const r = await chatJSON(
      [
        {
          role: 'system',
          content: `${style} Reply with JSON only: {"lines": {"<number>": "<translation>"}} with one entry for every numbered line you are given.`,
        },
        { role: 'user', content: JSON.stringify(Object.fromEntries(batch.map(l => [l.i, l.text]))) },
      ],
      { maxTokens: 6000 },
    )
    provider = r.provider.id
    const got = (r.data as any)?.lines ?? {}
    for (const l of batch) {
      const t = got[l.i] ?? got[String(l.i)]
      if (typeof t === 'string' && t.trim()) out[l.i] = t.trim().slice(0, 600)
    }
  }
  return { lines: out, missing: lines.length - Object.keys(out).length, provider }
}
