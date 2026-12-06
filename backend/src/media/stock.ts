// Stock B-roll from Pexels (free, no attribution required, though we credit the creator anyway).
// Search returns small previews; choosing a clip downloads one HD file into storage so the preview
// and the export use the same footage. Clips are shared by every project on this server.
import fs from 'node:fs'
import path from 'node:path'
import { config } from '../config'
import { dirs, ensure } from '../storage'

export interface StockClip {
  id: string
  name: string
  dur: number
  thumb: string
  preview: string
  by: string
  url: string
}
const ID = /^px\d{1,12}$/
const meta = () => path.join(dirs.stock(), 'index.json')
const readMeta = (): Record<string, StockClip> => {
  try {
    return JSON.parse(fs.readFileSync(meta(), 'utf8'))
  } catch {
    return {}
  }
}

export const stockOn = () => !!config.pexelsKey
export const stockFile = (id: string) => (ID.test(id) ? path.join(dirs.stock(), `${id}.mp4`) : null)
export const stockInfo = (id: string) => readMeta()[id] ?? null

async function pexels(url: string) {
  const res = await fetch(url, { headers: { Authorization: config.pexelsKey } })
  if (res.status === 429)
    throw Object.assign(new Error('The stock library is busy (hourly limit). Try again later.'), {
      status: 429,
    })
  if (!res.ok) throw Object.assign(new Error(`Stock search failed (${res.status}).`), { status: 502 })
  return res.json() as Promise<any>
}
const pick = (files: any[], maxH: number) =>
  files
    .filter(f => f.file_type === 'video/mp4' && f.height)
    .sort((a, b) => b.height - a.height)
    .find(f => f.height <= maxH) ?? files[files.length - 1]
const toClip = (v: any): StockClip => ({
  id: 'px' + v.id,
  name:
    String(v.url ?? '')
      .split('/')
      .filter(Boolean)
      .pop()
      ?.replace(/-\d+$/, '')
      .replace(/-/g, ' ')
      .slice(0, 60) || `Stock clip ${v.id}`,
  dur: Math.max(1000, Math.min(8000, Math.round(v.duration * 1000))),
  thumb: v.image,
  preview: pick(v.video_files ?? [], 400)?.link ?? '',
  by: v.user?.name ?? 'Pexels',
  url: v.url,
})

export async function searchStock(q: string): Promise<StockClip[]> {
  const j = await pexels(
    `https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&per_page=12&orientation=landscape&size=medium`,
  )
  return (j.videos ?? []).map(toClip)
}

/** Download a clip once (720p or the nearest size) and remember its details. */
export async function fetchStock(id: string): Promise<StockClip> {
  if (!ID.test(id)) throw Object.assign(new Error('Unknown stock clip.'), { status: 400 })
  const have = readMeta()[id]
  const file = stockFile(id)!
  if (have && fs.existsSync(file)) return have
  const v = await pexels(`https://api.pexels.com/videos/videos/${id.slice(2)}`)
  const f = pick(v.video_files ?? [], 720)
  if (!f?.link) throw Object.assign(new Error('That clip has no downloadable file.'), { status: 502 })
  const res = await fetch(f.link)
  if (!res.ok || !res.body)
    throw Object.assign(new Error(`Download failed (${res.status}).`), { status: 502 })
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > 80 * 1024 ** 2) throw Object.assign(new Error('That clip is too large.'), { status: 413 })
  ensure(dirs.stock())
  fs.writeFileSync(file, buf)
  const clip = toClip(v)
  const all = readMeta()
  all[id] = clip
  fs.writeFileSync(meta(), JSON.stringify(all))
  return clip
}
