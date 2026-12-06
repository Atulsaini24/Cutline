/* Undo one change by describing it: "undo the music change but keep the cuts", "take off the transitions",
   "revert the captions". Every edit is a separate record in the op log, so one change can be taken back
   while everything done after it stays: an AI run becomes a revertRun, single edits a revertOps. */
import type { NewOp, OpRecord } from './timeline'

/** What each kind of edit is about, in the words people use for it. */
const TOPICS: Record<string, string[]> = {
  cut: [
    'cut',
    'cuts',
    'trim',
    'trims',
    'edit',
    'edits',
    'removal',
    'removed',
    'deleted',
    'pause',
    'pauses',
    'filler',
    'fillers',
    'um',
    'ums',
    'take',
    'takes',
    'retake',
    'retakes',
  ],
  sound: [
    'sound',
    'audio',
    'music',
    'song',
    'track',
    'studio',
    'volume',
    'lofi',
    'lo-fi',
    'ambient',
    'noise',
  ],
  transition: [
    'transition',
    'transitions',
    'dissolve',
    'dissolves',
    'fade',
    'fades',
    'dip',
    'flash',
    'zoom',
    'slide',
    'wipe',
    'blur',
  ],
  look: [
    'look',
    'colour',
    'color',
    'grade',
    'grading',
    'filter',
    'cinematic',
    'warm',
    'cool',
    'vivid',
    'vintage',
    'mono',
    'black',
    'white',
  ],
  captions: ['caption', 'captions', 'subtitle', 'subtitles', 'karaoke', 'pop', 'neon', 'highlight'],
  translation: ['translation', 'translated', 'language', 'spanish', 'hindi', 'french', 'german'],
  text: ['text', 'title', 'titles', 'lower', 'third', 'callout', 'callouts', 'heading'],
  broll: ['broll', 'b-roll', 'cutaway', 'cutaways', 'stock', 'footage'],
  shorts: ['short', 'shorts', 'vertical', 'clip', 'clips'],
  chapters: ['chapter', 'chapters', 'marker', 'markers'],
  order: ['move', 'moved', 'order', 'reorder', 'reordered', 'swap'],
  speed: ['speed', 'faster', 'slower', 'slow-mo', 'slowmo', 'fast'],
  extra: ['voiceover', 'voice-over', 'narration', 'overlay'],
}
const TYPE_TOPIC: Record<string, string> = {
  cut: 'cut',
  deleteClip: 'cut',
  split: 'cut',
  trim: 'cut',
  restore: 'cut',
  setAudio: 'sound',
  setTransition: 'transition',
  setTransitionAll: 'transition',
  setTransitionLength: 'transition',
  setLook: 'look',
  captionEdit: 'captions',
  captionStyle: 'captions',
  captionsOn: 'captions',
  captionLook: 'captions',
  captionTranslate: 'translation',
  addText: 'text',
  updateText: 'text',
  removeText: 'text',
  addBroll: 'broll',
  removeBroll: 'broll',
  moveBroll: 'broll',
  addShorts: 'shorts',
  removeShort: 'shorts',
  addMarker: 'chapters',
  removeMarker: 'chapters',
  moveClip: 'order',
  setSpeed: 'speed',
  addAudio: 'extra',
  updateAudio: 'extra',
  removeAudio: 'extra',
}
const topicsIn = (words: string[]) =>
  new Set(
    Object.entries(TOPICS)
      .filter(([, ws]) => words.some(w => ws.includes(w)))
      .map(([t]) => t),
  )
const tokens = (s: string) =>
  s
    .toLowerCase()
    .replace(/[“”"’']/g, '')
    .split(/[^a-z0-9-]+/)
    .filter(Boolean)
const FILLER = new Set(
  'the a an my your that this those these change changes edit edits you i we did made added put on off from to of it all every last first please and but keep'.split(
    ' ',
  ),
)

export interface Change {
  key: string
  runId: string | null
  ids: string[]
  label: string
  topics: Set<string>
  version: number
}

/** The changes still in effect, newest first: each AI run is one change, other edits one each. */
export function activeChanges(log: OpRecord[], cursor: number): Change[] {
  const live = log.slice(0, cursor)
  const runsOff = new Set(live.filter(o => o.type === 'revertRun').map(o => (o as any).p.runId as string))
  const opsOff = new Set(live.flatMap(o => (o.type === 'revertOps' ? ((o as any).p.ids as string[]) : [])))
  const byKey = new Map<string, Change>()
  for (const o of live) {
    if (
      o.type === 'revertRun' ||
      o.type === 'revertOps' ||
      o.type === 'setState' ||
      opsOff.has(o.id) ||
      (o.runId && runsOff.has(o.runId))
    )
      continue
    const key = o.runId ?? o.id
    const c = byKey.get(key) ?? {
      key,
      runId: o.runId ?? null,
      ids: [],
      label: o.label,
      topics: new Set<string>(),
      version: o.version,
    }
    c.ids.push(o.id)
    c.version = o.version
    const t = TYPE_TOPIC[o.type]
    if (t) c.topics.add(t)
    tokens(o.label).forEach(w => topicsIn([w]).forEach(t => c.topics.add(t)))
    byKey.set(key, c)
  }
  return [...byKey.values()].sort((a, b) => b.version - a.version)
}

export interface DescribedUndo {
  ops: NewOp[]
  said: string
  changes: Change[]
}

/** Read "undo the X (but keep the Y)". Null when it isn't that kind of request, or names nothing in particular
 *  (plain "undo" or "undo that" stay a normal one-step undo). */
export function describeUndo(
  text: string,
  log: OpRecord[],
  cursor: number,
): DescribedUndo | { error: string } | null {
  const m = text
    .trim()
    .match(
      /^(?:please\s+)?(?:undo|revert|reverse|roll\s*back|take\s+(?:back|off|out)|get\s+rid\s+of\s+the\s+(?:last\s+)?(?:change|edit)s?\s+(?:to|on)|remove\s+(?:the\s+)?(?:last\s+)?(?:change|edit)s?\s+(?:to|on))\s+(.+?)(?:\s*[,;]?\s*(?:but|and|while)\s+keep(?:ing)?\s+(.+))?[.!]?$/i,
    )
  if (!m) return null
  const target = tokens(m[1]).filter(w => !FILLER.has(w))
  const keep = topicsIn(tokens(m[2] ?? ''))
  if (!target.length) return null
  const want = topicsIn(target)
  const all = /\b(all|every|each)\b/i.test(m[1])
  const changes = activeChanges(log, cursor)
  // score: the topic matches first, then words shared with the change's own label ("the yellow captions")
  const scored = changes
    .map(c => {
      const label = new Set(tokens(c.label))
      const shared = target.filter(w => label.has(w)).length
      const topic = [...want].some(t => c.topics.has(t)) ? 1 : 0
      const blocked = [...keep].some(t => c.topics.has(t) && !want.has(t))
      return { c, score: blocked ? 0 : topic * 2 + shared / target.length }
    })
    .filter(x => x.score >= (want.size ? 2 : 0.5))
  if (!scored.length)
    return { error: `I couldn’t find a change matching “${m[1].trim()}” that is still in effect.` }
  const best = Math.max(...scored.map(x => x.score))
  const picked = (all ? scored : scored.filter(x => x.score === best).slice(0, 1)).map(x => x.c)
  const ops: NewOp[] = []
  const single = picked.filter(c => !c.runId).flatMap(c => c.ids)
  for (const c of picked)
    if (c.runId)
      ops.push({
        type: 'revertRun',
        author: 'user',
        runId: null,
        label: `Took back: ${c.label}`,
        p: { runId: c.runId },
      } as NewOp)
  if (single.length)
    ops.push({
      type: 'revertOps',
      author: 'user',
      runId: null,
      label: `Took back: ${picked
        .filter(c => !c.runId)
        .map(c => c.label)
        .join(', ')
        .slice(0, 120)}`,
      p: { ids: single },
    } as NewOp)
  const kept = m[2]
    ? ` Everything else, including ${m[2].trim().replace(/[.!]$/, '')}, stays.`
    : ' Everything done after it stays.'
  return {
    ops,
    changes: picked,
    said: `Took back ${picked.length === 1 ? `“${picked[0].label}”` : `${picked.length} changes: ${picked.map(c => `“${c.label}”`).join(', ')}`}.${kept}`,
  }
}
