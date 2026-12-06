// The edit agent. A free LLM (Gemini, Groq, OpenRouter or a local Ollama model) reads the transcript
// and answers in JSON: which sentences or quoted phrases to cut, which Shorts to make, and switches
// for the mechanical jobs (fillers, pauses, retakes) that deterministic code does more precisely.
// This code turns every proposal into exact millisecond ranges and validates each one against the
// timeline. Bad proposals get one repair round. If the provider is missing, rate-limited or down,
// the rule planner answers instead, so the editor never dead-ends.
import { config } from '../config'
import { chatJSON, LlmError } from './llm'
import {
  buildPlan,
  fillerRanges,
  finalizeItems,
  GROUP_ORDER,
  intentIsEmpty,
  makeShort,
  parseIntent,
  parseTime,
  pauseRanges,
  planHasEdits,
  retakeRanges,
  RULES_HELP,
  strength,
  type Plan,
  type PlanExtras,
  type PlanItem,
  type Prefs,
  type PublishKit,
} from '../../../shared/planner'
import { BROLL_LIBRARY, MUSIC_LIBRARY } from '../../../shared/sample'
import {
  CAPTION_STYLES,
  LOOK_IDS,
  TRANSITION_IDS,
  lookError,
  lookInfo,
  resolveLook,
  transitionInfo,
  type CaptionLook,
  type LookId,
  type TransitionKind,
} from '../../../shared/fx'
import { quickPlan } from '../../../shared/quick'
import { clipsForModel } from '../../../shared/arrange'
import { MAIN, autoCams, sortCuts } from '../../../shared/multicam'
import { applyOp, validateOp, type OpRecord, type TimelineState, type Short } from '../../../shared/timeline'
import type { MediaIndex, Range } from '../../../shared/types'

export interface Turn {
  role: 'user' | 'agent'
  text: string
}
export interface AgentResult {
  plan: Plan
  provider: string
  model: string | null
  usage: { input: number; output: number } | null
  llmMs: number
  error?: string
}

const fmt = (ms: number) =>
  `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${Math.floor(ms / 100) % 10}`
const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')
const seqLen = (st: TimelineState) => st.v1.reduce((a, iv) => a + iv.e - iv.s, 0)
const LLM_GROUPS = ['Pre-roll chatter', 'Earlier takes', 'Off-topic', 'Requested cuts', 'Other']

/** Compact, numbered transcript. Already-cut words become ✂ so the model doesn't propose them again. */
export function transcriptForModel(ix: MediaIndex, st: TimelineState, budgetWords: number) {
  const kept = (ms: number) => st.v1.some(iv => ms >= iv.s && ms < iv.e)
  const lines: string[] = []
  let used = 0
  let shownUntil = -1
  for (const s of ix.sentences) {
    if (used + s.w.length > budgetWords && lines.length) break
    const gap = s.i > 0 ? s.s - ix.sentences[s.i - 1].e : s.s
    if (gap >= 1000) lines.push(`  (pause ${(gap / 1000).toFixed(1)}s)`)
    const parts: string[] = []
    for (const w of s.w) {
      if (kept((w.s + w.e) / 2)) parts.push(w.text)
      else if (parts[parts.length - 1] !== '✂') parts.push('✂')
    }
    const allCut = parts.length === 1 && parts[0] === '✂'
    const spk = ix.speakers.find(x => x.id === s.spk)?.name ?? s.spk
    const tag = allCut
      ? ' {already cut}'
      : s.tag === 'retake'
        ? ` {earlier take of S${s.i + 1}}`
        : s.tag === 'preroll'
          ? ' {before the intro}'
          : ''
    lines.push(`S${s.i} [${fmt(s.s)}] ${spk}: ${allCut ? '' : parts.join(' ')}${tag}`)
    used += s.w.length
    shownUntil = s.i
  }
  const hidden = ix.sentences.length - 1 - shownUntil
  if (hidden > 0)
    lines.push(
      `… (S${shownUntil + 1}–S${ix.sentences.length - 1} not shown: transcript trimmed to fit the model's free limits)`,
    )
  return { text: lines.join('\n'), shownUntil, truncated: hidden > 0 }
}

function systemPrompt(prefs: Prefs) {
  const k = strength(prefs)
  return `You are Cutline, a friendly, sharp assistant video editor working beside a creator. You never touch the video yourself. You read a numbered transcript and reply with JSON; a program checks every edit before the creator sees it, and nothing changes until they press Apply.

Transcript format: "S12 [1:02.3] Name: words". "(pause 1.4s)" lines show silence. ✂ marks words that are already cut. {earlier take of S13} marks a false start that is repeated next. {before the intro} marks chatter before the real start.

Reply with ONE JSON object and nothing else, in this shape (leave out or empty anything the instruction doesn't need):
{
  "summary": "One or two plain, warm sentences to the creator about what you'll do, starting with I'll",
  "answer": null,
  "moments": [ { "sentence": 9, "label": "where Dev explains flat walls" } ],
  "removeFillers": false,
  "removeRetakes": false,
  "shortenPausesOver": null,
  "cutSentences": [ { "from": 3, "to": 4, "group": "Off-topic", "reason": "short reason" } ],
  "cutPhrases": [ { "sentence": 12, "text": "exact words copied from S12", "group": "Other", "reason": "short reason" } ],
  "cutRanges": [ { "from": "1:20", "to": "1:45", "reason": "only when the creator gives times" } ],
  "shorts": [ { "from": 30, "to": 38, "title": "catchy title", "hook": "the opening line", "score": 85 } ],
  "captions": null,
  "broll": [ { "sentence": 16, "asset": "mic", "reason": "they start talking about the mic" } ],
  "chapters": [ { "sentence": 0, "title": "Intro" } ],
  "audio": null,
  "transitions": null,
  "look": null,
  "texts": [ { "kind": "title", "sentence": 0, "text": "Sleep, explained", "sub": "Episode 12", "seconds": 3 } ],
  "publish": null,
  "arrange": null,
  "cameras": null
}
Field meanings:
- answer: when the creator asks a question (what is this about, how long, who says, what should I cut, give me feedback), answer it here in a few helpful sentences, quoting the transcript, and propose no edits unless they also asked for one.
- Hook check ("rate my hook", "is my opening strong"): judge only the first 10 seconds of the KEPT edit. In answer, give a score like "Hook: 6/10", one sentence on why (does it promise a payoff, is there a slow intro or greeting first), then quote the strongest line from later in the transcript that would make a better opening and say where it is. If the opening has a greeting or throat-clearing, also put those sentences in cutSentences.
- Meaning check ("read the edited transcript", "did a cut break the meaning"): read only what is KEPT (words not marked ✂). In answer, list each place where a cut leaves a sentence that no longer makes sense, a reference to something that was cut ("as I said", "that one"), or an abrupt jump in topic, with its time and a short quote. If it all reads well, say so in one sentence. Propose no edits.
- moments: when they ask to find or jump to something ("where do we talk about X"), list the matching sentences. For things that are SEEN rather than said ("where is the laptop on screen", "when does she hold up the mic"), use the "What's on screen" list and give {"at": "1:05", "label": "..."} instead of a sentence.
- What's on screen: when a "What's on screen" list is given, use it for any visual request. To cut what is seen ("cut whenever he looks away", "remove the parts with the slide"), use cutRanges with the frame times (a frame covers the time until the next one). Lay B-roll over talking heads, never over frames that show something the viewer needs to see (a product, a screen, text on a slide). If no list is given and they ask about visuals, say the frames haven't been analysed yet.
- removeFillers: true removes every um, uh and "you know" (code finds them precisely).
- removeRetakes: true removes every sentence marked {earlier take of ...}.
- shortenPausesOver: a number of seconds (for example 1.5) to shorten every longer pause, or null.
- "group" is one of: ${LLM_GROUPS.join(', ')}.
- captions: to switch captions or change their look, null to leave them: {"on": true or false, "style": "clean" | "bold" | "boxed" | "karaoke" | "pop" | "neon" | "minimal", "color": "#RRGGBB", "highlight": "#RRGGBB", "position": "top" | "middle" | "bottom", "size": "S" | "M" | "L", "uppercase": true or false, "wordsAtOnce": 0 to 6 (0 = full lines), "animation": "none" | "highlight" | "karaoke" | "pop" | "glow"}. Include only the keys that change. Styles: clean (simple lines), bold (big words, spoken one lights up), boxed (dark box), karaoke (words fill with colour), pop (words bounce in, Shorts style), neon (glow), minimal (small serif).
- transitions: {"kind": "dissolve" | "dip" | "flash" | "zoom" | "slide" | "wipe" | "blur" | null} puts that transition on every cut (dip = fade through black, flash = quick white flash, zoom = punch in); null kind removes them. Leave the field null for no change.
- look: a colour look for the whole video: "warm" | "cool" | "vivid" | "cinematic" (teal and orange with film bars) | "vintage" | "mono" (black and white) | "none" (original colours); null for no change.
- texts: text on screen. kind "title" (big centred title), "lower" (lower third: a name and role, bottom left) or "callout" (a short pill at the top: a stat, tip or joke). It appears when that sentence starts and stays "seconds" seconds (1 to 10). "text" is at most 60 characters; "sub" is an optional second line for titles and lower thirds. Use the speakers' real names for lower thirds.
- broll: cutaway shots laid over a sentence, only from the B-roll library listed in the message, only where the shot matches what is being said.
- audio: {"studio": true or false, "music": "lofi" | "ambient" | null, "musicVol": 0 to 1} to clean up the sound (Studio sound removes hiss and rumble, adds presence, evens levels) or to add, change or remove background music from the music library in the message. Music always dips under speech by itself. Leave out keys you don't change; null for no change.
- chapters: chapter markers to add to the timeline, each starting on the sentence that opens the section. The first chapter starts at S0.
- publish: when asked for titles, a description, chapters for YouTube, hashtags or "get it ready to post": {"titles": [three title ideas], "description": "a 2 to 4 sentence description in the creator's voice", "chapters": [{"sentence": 0, "title": "Intro"}], "hashtags": ["#tag"]}.
- arrange: to reorder clips or change speed, using the numbered clip list when one is given: {"order": [3, 1, 2] (clip numbers, in the new play order; clips you leave out keep their order after these), "speed": [{"clip": 2, "speed": 1.5}, {"from": 10, "to": 12, "speed": 2}] (a clip, or a run of sentences; speed 0.5 to 2: above 1 is faster, for setup, walking, waiting; below 1 is slow motion)}. Use it for "move the intro to the end", "start with the part about X", "speed up the boring setup", "slow motion on the jump".
- cameras: only when camera angles are listed. "auto" switches cameras by who is speaking; or a list [{"sentence": 5, "camera": "<angle name or main>"}] to show that camera from that sentence on. Use it for "switch cameras", "show the wide shot when Maya talks", "use angle B for the intro".
Rules:
- Use cutSentences for whole sentences and cutPhrases for part of one sentence. Copy phrase text exactly; never paraphrase.
- Do only what the instruction asks. Leave captions, broll, chapters, audio, transitions, look, texts and publish out unless the creator asks for them (or for something like "make it ready to post"). Use the switches instead of listing fillers or pauses one by one.
- When you write to the creator (summary, answer, labels, reasons), never mention sentence numbers like S15: quote the words or give the time instead, like "at 1:03".
- Earlier turns of the conversation are given for context: "undo that" or "do the same for the ending" refer to them.
- Never cut words marked ✂ again. Keep the meaning intact.${prefs.keepJokes ? ' Keep jokes, laughter and asides that land.' : ''}
- Cutting strength is ${k.label}: when asked to tighten or clean up, shorten pauses over ${(k.pause / 1000).toFixed(1)}s.
- A Short is a self-contained 20 to 60 second stretch of consecutive sentences that opens on a strong line. Score it 0 to 100.
- If something can't be done with these tools (for example changing what someone said in the audio, generating new footage, removing a background or moving the camera), say so kindly in the summary and suggest the closest thing you can do.`
}

interface Proposal {
  arrange?: any
  cameras?: any
  transitions?: any
  look?: any
  texts?: any[]
  audio?: any
  summary?: string
  answer?: string | null
  moments?: any[]
  removeFillers?: boolean
  removeRetakes?: boolean
  shortenPausesOver?: number | null
  cutSentences?: any[]
  cutPhrases?: any[]
  cutRanges?: any[]
  shorts?: any[]
  captions?: any
  broll?: any[]
  chapters?: any[]
  publish?: any
}
const arr = (x: unknown) => (Array.isArray(x) ? x : [])

function sentenceSpan(ix: MediaIndex, a: number, b: number): Range {
  const A = ix.sentences[a],
    B = ix.sentences[b],
    N = ix.sentences[b + 1]
  return { s: A.s, e: N ? Math.max(B.e, N.s - 250) : B.e }
}
/** Find the quoted words inside a sentence (or its neighbours), tolerant of punctuation and case. */
export function locatePhrase(ix: MediaIndex, sentence: number, text: string): Range | null {
  const target = String(text ?? '')
    .split(/\s+/)
    .map(norm)
    .filter(Boolean)
  if (!target.length) return null
  for (const si of [sentence, sentence + 1, sentence - 1]) {
    const S = ix.sentences[si]
    if (!S) continue
    const toks = S.w.map(w => norm(w.text))
    for (let i = 0; i + target.length <= toks.length; i++) {
      if (!target.every((t, k) => toks[i + k] === t)) continue
      if (i === 0 && i + target.length === toks.length) return sentenceSpan(ix, si, si)
      const first = S.w[i],
        last = S.w[i + target.length - 1],
        nx = ix.words[last.i + 1]
      return { s: first.s, e: nx && nx.sent === last.sent ? nx.s : last.e }
    }
  }
  return null
}

export function toPlan(
  ix: MediaIndex,
  st: TimelineState,
  log: OpRecord[],
  input: Proposal,
  shownUntil: number,
) {
  const errors: string[] = []
  const cands: PlanItem[] = []
  const grp = (g: unknown) => (typeof g === 'string' && GROUP_ORDER.includes(g) ? g : 'Other')
  const inShown = (i: number) => Number.isInteger(i) && i >= 0 && i <= shownUntil
  for (const c of arr(input.cutSentences)) {
    const a = Number(c?.from),
      b = Number(c?.to ?? c?.from)
    if (!inShown(a) || !inShown(b) || b < a) {
      errors.push(`cutSentences S${c?.from}–S${c?.to}: sentence numbers out of range`)
      continue
    }
    const r = sentenceSpan(ix, a, b)
    cands.push({ group: grp(c.group), s: r.s, e: r.e, reason: String(c.reason ?? '').slice(0, 140) })
  }
  for (const c of arr(input.cutPhrases)) {
    const si = Number(c?.sentence)
    if (!inShown(si)) {
      errors.push(`cutPhrases S${c?.sentence}: sentence number out of range`)
      continue
    }
    const r = locatePhrase(ix, si, c.text)
    if (!r) {
      errors.push(`cutPhrases S${si}: the words “${String(c.text).slice(0, 60)}” are not in that sentence`)
      continue
    }
    cands.push({ group: grp(c.group), s: r.s, e: r.e, reason: String(c.reason ?? '').slice(0, 140) })
  }
  for (const c of arr(input.cutRanges)) {
    const a = parseTime(String(c?.from ?? '')),
      b = parseTime(String(c?.to ?? ''))
    if (a === null || b === null || b <= a || a >= ix.duration) {
      errors.push(`cutRanges ${c?.from}–${c?.to}: not a valid time range`)
      continue
    }
    cands.push({
      group: 'Requested cuts',
      s: a,
      e: Math.min(b, ix.duration),
      reason: String(c.reason ?? 'Requested range').slice(0, 140),
    })
  }
  if (input.removeRetakes === true)
    retakeRanges(ix, () => true).forEach(r =>
      cands.push({ group: 'Earlier takes', ...r, reason: 'Kept the later, complete take' }),
    )
  if (input.removeFillers === true)
    fillerRanges(ix, () => true).forEach(r =>
      cands.push({ group: 'Filler words', ...r, reason: 'Filler word' }),
    )
  const pz = Number(input.shortenPausesOver)
  if (input.shortenPausesOver != null && Number.isFinite(pz) && pz > 0) {
    const min = Math.max(400, Math.round(pz * 1000))
    pauseRanges(ix, min, () => true).forEach(r =>
      cands.push({ group: 'Long pauses', ...r, reason: `Pause longer than ${(min / 1000).toFixed(1)} s` }),
    )
  }
  // dedupe against each other and the current timeline, then check each cut in order like the server will
  const fin = finalizeItems(st, cands)
  const work: TimelineState = JSON.parse(JSON.stringify(st))
  const items: PlanItem[] = []
  for (const it of fin.items) {
    const op = { type: 'cut' as const, author: 'agent' as const, label: it.group, p: { s: it.s, e: it.e } }
    const err = validateOp(work, op, log)
    if (err) {
      errors.push(`${it.group} ${fmt(it.s)}: ${err}`)
      continue
    }
    applyOp(work, { ...op, id: 'tmp', version: 0, at: 0 })
    items.push(it)
  }
  const have = new Set(st.shorts.map(x => x.id))
  const shorts: Short[] = arr(input.shorts).flatMap((x: any) => {
    const a = Number(x?.from),
      b = Number(x?.to)
    if (!inShown(a) || !inShown(b) || b < a) {
      errors.push(`short S${x?.from}–S${x?.to}: sentence numbers out of range`)
      return []
    }
    const sh = makeShort(
      ix,
      a,
      b,
      String(x.title ?? 'Short').slice(0, 80),
      String(x.hook ?? '').slice(0, 160),
      Math.max(0, Math.min(100, Math.round(Number(x.score) || 70))),
    )
    if (sh.dur < 8000 || sh.dur > 90000) {
      errors.push(`short S${a}–S${b}: ${Math.round(sh.dur / 1000)} s is outside 8–90 s`)
      return []
    }
    return have.has(sh.id) ? [] : [sh]
  })
  const groups = GROUP_ORDER.map(g => ({ name: g, items: items.filter(x => x.group === g) }))
    .filter(g => g.items.length)
    .map(g => ({ ...g, ms: g.items.reduce((a, x) => a + x.e - x.s, 0) }))
  const summary =
    typeof input.summary === 'string' && input.summary.trim()
      ? input.summary.trim().slice(0, 600)
      : 'I’ll make the edits below.'
  const plan: Plan = {
    summary,
    groups,
    shorts,
    items,
    total: items.length,
    ms: items.reduce((a, x) => a + x.e - x.s, 0),
    adjusted: 0,
    source: 'llm',
  }
  const kept = (si: number) => {
    const S = ix.sentences[si]
    return !!S && S.w.some(w => st.v1.some(iv => (w.s + w.e) / 2 >= iv.s && (w.s + w.e) / 2 < iv.e))
  }
  const clip = (t: unknown, n: number) =>
    String(t ?? '')
      .trim()
      .slice(0, n)
  if (typeof input.answer === 'string' && input.answer.trim())
    plan.answer = input.answer.trim().slice(0, 1500)
  const moments = arr(input.moments)
    .flatMap((m: any) => {
      // a moment is a sentence, or a time for things that are seen rather than said
      if (m?.at != null && m?.sentence == null) {
        const at = parseTime(String(m.at))
        if (at == null || at < 0 || at > ix.duration) {
          errors.push(`moment at "${m.at}": not a time inside the recording`)
          return []
        }
        return [{ at, label: clip(m.label, 120) || 'On screen' }]
      }
      const si = Number(m?.sentence)
      if (!inShown(si)) {
        errors.push(`moment S${m?.sentence}: sentence number out of range`)
        return []
      }
      return [{ at: ix.sentences[si].s, label: clip(m.label, 120) || `S${si}` }]
    })
    .slice(0, 20)
  if (moments.length) plan.moments = moments
  const extras: PlanExtras = {}
  const c = input.captions
  if (c && typeof c === 'object') {
    const cap: NonNullable<PlanExtras['captions']> = {}
    if (typeof c.on === 'boolean' && c.on !== st.cap.on) cap.on = c.on
    if ((CAPTION_STYLES as readonly string[]).includes(c.style) && c.style !== st.cap.style)
      cap.style = c.style
    if (cap.on !== undefined || cap.style) extras.captions = cap
    // finer changes to the look, each checked like a manual one
    const want: Partial<CaptionLook> = {}
    const hex = (v: unknown) =>
      typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v)
        ? ('#' + v.replace('#', '')).toUpperCase()
        : undefined
    if (hex(c.color)) want.color = hex(c.color)
    if (hex(c.highlight ?? c.accent)) want.accent = hex(c.highlight ?? c.accent)
    if (['top', 'middle', 'bottom'].includes(c.position)) want.pos = c.position
    if (['S', 'M', 'L'].includes(c.size)) want.size = c.size
    if (typeof c.uppercase === 'boolean') want.upper = c.uppercase
    const wa = Number(c.wordsAtOnce)
    if (c.wordsAtOnce != null && Number.isInteger(wa) && wa >= 0 && wa <= 6) want.chunk = wa
    if (['none', 'highlight', 'karaoke', 'pop', 'glow'].includes(c.animation)) want.anim = c.animation
    const cur = resolveLook(cap.style ?? st.cap.style, cap.style ? {} : st.cap.look)
    const diff = Object.fromEntries(
      Object.entries(want).filter(([k, v]) => cur[k as keyof CaptionLook] !== v),
    ) as Partial<CaptionLook>
    if (Object.keys(diff).length && !lookError(diff)) extras.captionLook = diff
  }
  const tr = input.transitions
  if (tr && typeof tr === 'object' && 'kind' in tr) {
    const kind =
      tr.kind === null || tr.kind === 'none'
        ? null
        : TRANSITION_IDS.includes(tr.kind)
          ? (tr.kind as TransitionKind)
          : undefined
    if (kind === undefined)
      errors.push(`transitions: "${tr.kind}" is not one of ${TRANSITION_IDS.join(', ')}`)
    else if (kind !== (st.fx?.transAll ?? null) || Object.keys(st.fx?.trans ?? {}).length)
      extras.transitions = { kind }
  }
  if (typeof input.look === 'string') {
    const look =
      input.look === 'none' ? null : LOOK_IDS.includes(input.look) ? (input.look as LookId) : undefined
    if (look === undefined) errors.push(`look: "${input.look}" is not one of ${LOOK_IDS.join(', ')}, none`)
    else if (look !== (st.fx?.look ?? null)) extras.look = { look }
  }
  const texts = arr(input.texts)
    .flatMap((t: any) => {
      const si = Number(t?.sentence ?? 0)
      if (!inShown(si)) {
        errors.push(`text S${t?.sentence}: sentence number out of range`)
        return []
      }
      const kind = (['title', 'lower', 'callout'] as const).find(
        k => k === t?.kind || (k === 'lower' && /lower/i.test(String(t?.kind))),
      )
      const text = clip(t?.text, 60),
        sub = clip(t?.sub, 80) || undefined
      if (!kind || !text) {
        errors.push(`text S${si}: needs a kind (title, lower or callout) and some text`)
        return []
      }
      const secs = Math.max(1, Math.min(10, Number(t?.seconds) || (kind === 'title' ? 3 : 4)))
      const at = si === 0 ? (st.v1[0]?.s ?? 0) : ix.sentences[si].s
      if (st.texts?.some(x => x.text === text && Math.abs(x.at - at) < 2000)) return []
      return [{ kind, text, sub: kind === 'callout' ? undefined : sub, at, dur: Math.round(secs * 1000) }]
    })
    .slice(0, 10)
  if (texts.length) extras.texts = texts
  const broll = arr(input.broll)
    .flatMap((b: any) => {
      const si = Number(b?.sentence)
      const asset = BROLL_LIBRARY.find(a => a.id === b?.asset)
      if (!inShown(si) || !kept(si)) {
        errors.push(`broll S${b?.sentence}: that sentence is out of range or already cut`)
        return []
      }
      if (!asset) {
        errors.push(
          `broll S${si}: "${b?.asset}" is not in the B-roll library (${BROLL_LIBRARY.map(a => a.id).join(', ')})`,
        )
        return []
      }
      if (st.broll.some(x => Math.abs(x.anchor - ix.sentences[si].s) < 1500)) return []
      return [
        {
          asset: asset.id,
          at: ix.sentences[si].s,
          dur: asset.dur,
          reason: clip(b.reason, 140) || asset.name,
        },
      ]
    })
    .slice(0, 8)
  if (broll.length) extras.broll = broll
  const toChapters = (list: unknown) =>
    arr(list)
      .flatMap((ch: any) => {
        const si = Number(ch?.sentence)
        if (!inShown(si)) {
          errors.push(`chapter S${ch?.sentence}: sentence number out of range`)
          return []
        }
        return [{ at: si === 0 ? 0 : ix.sentences[si].s, label: clip(ch.title, 60) || 'Chapter' }]
      })
      .sort((a, b) => a.at - b.at)
      .filter((ch, i, all) => !i || ch.at - all[i - 1].at > 5000)
      .slice(0, 20)
  const chapters = toChapters(input.chapters).filter(
    ch => !st.markers.some(m => Math.abs(m.at - ch.at) < 1000),
  )
  if (chapters.length) extras.chapters = chapters
  const a = input.audio
  if (a && typeof a === 'object') {
    const cur = st.audio ?? { studio: false, music: null, musicVol: 0.5 }
    const out: NonNullable<PlanExtras['audio']> = {}
    if (typeof a.studio === 'boolean' && a.studio !== cur.studio) out.studio = a.studio
    if (
      (a.music === null || MUSIC_LIBRARY.some(m => m.id === a.music)) &&
      a.music !== undefined &&
      a.music !== cur.music
    )
      out.music = a.music
    const v = Number(a.musicVol)
    if (a.musicVol != null && Number.isFinite(v)) {
      const c = Math.max(0, Math.min(1, v > 1 ? v / 100 : v))
      if (Math.abs(c - cur.musicVol) > 0.02) out.musicVol = Math.round(c * 100) / 100
    }
    if (Object.keys(out).length) extras.audio = out
  }
  // reorder and speed: clip numbers refer to the play order the model was shown
  const ar = input.arrange
  if (ar && typeof ar === 'object') {
    const clipAt = (n: unknown) => {
      const k = Number(n)
      return Number.isInteger(k) && k >= 1 && k <= st.v1.length ? st.v1[k - 1] : null
    }
    const order = arr(ar.order).map(clipAt)
    const req: NonNullable<PlanExtras['arrange']> = {}
    if (order.length && order.every(Boolean)) {
      const o = order.map(iv => ({ s: iv!.s, e: iv!.e }))
      if (o.some((x, i) => x.s !== st.v1[i].s)) req.order = o
    } else if (order.length) errors.push(`arrange.order: clip numbers must be between 1 and ${st.v1.length}`)
    const speeds = arr(ar.speed)
      .flatMap((x: any) => {
        const sp = Number(x?.speed)
        if (!(sp >= 0.5 && sp <= 2)) {
          errors.push(`arrange.speed: ${x?.speed} is outside 0.5 to 2`)
          return []
        }
        if (x?.clip != null) {
          const iv = clipAt(x.clip)
          if (!iv) {
            errors.push(`arrange.speed: there is no clip ${x.clip}`)
            return []
          }
          return [{ s: iv.s, e: iv.e, speed: sp }]
        }
        const a = Number(x?.from),
          b = Number(x?.to ?? x?.from)
        if (!inShown(a) || !inShown(b) || b < a) {
          errors.push(`arrange.speed S${x?.from}–S${x?.to}: sentence numbers out of range`)
          return []
        }
        return [{ ...sentenceSpan(ix, a, b), speed: sp }]
      })
      .slice(0, 20)
    if (speeds.length) req.speeds = speeds
    if (req.order || req.speeds)
      extras.arrange = {
        ...req,
        why: [
          req.order && 'New clip order',
          req.speeds && `${req.speeds.length} speed change${req.speeds.length > 1 ? 's' : ''}`,
        ]
          .filter(Boolean)
          .join(', '),
      }
  }
  // camera switches (multi-cam)
  const cm = input.cameras
  if (cm && st.cams?.angles.length) {
    if (cm === 'auto' || cm?.auto === true) {
      const cuts = autoCams(ix, st.cams)
      if (cuts.length) extras.cams = { cuts, why: `${cuts.length} camera switches by speaker` }
    } else if (Array.isArray(cm)) {
      const cuts = cm.flatMap((c: any) => {
        const si = Number(c?.sentence)
        if (!inShown(si)) {
          errors.push(`cameras S${c?.sentence}: sentence number out of range`)
          return []
        }
        const name = String(c?.camera ?? '')
          .toLowerCase()
          .trim()
        const cam =
          name === 'main' || name === 'main camera'
            ? MAIN
            : st.cams!.angles.find(a => a.name.toLowerCase() === name || a.id === c?.camera)?.id
        if (!cam) {
          errors.push(
            `cameras: "${c?.camera}" is not one of main, ${st.cams!.angles.map(a => a.name).join(', ')}`,
          )
          return []
        }
        return [{ at: Math.max(0, ix.sentences[si].s - 120), cam }]
      })
      if (cuts.length)
        extras.cams = {
          cuts: sortCuts([...st.cams.cuts, ...cuts]),
          why: `${cuts.length} camera switch${cuts.length > 1 ? 'es' : ''}`,
        }
    }
  }
  if (Object.keys(extras).length) plan.extras = extras
  const pub = input.publish
  if (pub && typeof pub === 'object') {
    const kit: PublishKit = {
      titles: arr(pub.titles)
        .map(t => clip(t, 100))
        .filter(Boolean)
        .slice(0, 5),
      description: clip(pub.description, 1200),
      chapters: toChapters(pub.chapters),
      hashtags: arr(pub.hashtags)
        .map(h => clip(h, 40).replace(/^#?/, '#').replace(/\s+/g, ''))
        .filter(h => h.length > 1)
        .slice(0, 10),
    }
    if (kit.titles.length || kit.description) plan.publish = kit
  }
  return { plan, errors }
}

/** A plan made by the instant parser. */
export function instantPlan(q: { extras: PlanExtras; said: string[] }): Plan {
  const list =
    q.said.length > 1 ? `${q.said.slice(0, -1).join(', ')} and ${q.said[q.said.length - 1]}` : q.said[0]
  return {
    summary: `Done: ${list}.`,
    groups: [],
    shorts: [],
    items: [],
    total: 0,
    ms: 0,
    adjusted: 0,
    source: 'rules',
    extras: q.extras,
  }
}

export function rulesFallback(
  ix: MediaIndex,
  st: TimelineState,
  instruction: string,
  prefs: Prefs,
  why?: string,
): Plan {
  const intent = parseIntent(instruction)
  if (intentIsEmpty(intent))
    return {
      summary: why ? `${why} ${RULES_HELP}` : RULES_HELP,
      groups: [],
      shorts: [],
      items: [],
      total: 0,
      ms: 0,
      adjusted: 0,
      source: 'rules',
    }
  const plan = buildPlan(ix, st, intent, prefs)
  return why ? { ...plan, note: `${why} The built-in planner made this plan instead.` } : plan
}

export async function planEdit(
  ix: MediaIndex,
  st: TimelineState,
  log: OpRecord[],
  instruction: string,
  prefs: Prefs,
  step: (s: string) => void,
  history: Turn[] = [],
): Promise<AgentResult> {
  const base = { provider: 'rules', model: null, usage: null, llmMs: 0 }
  // style and sound requests need no model: answered instantly
  const quick = quickPlan(instruction, st, { ix })
  if (quick) {
    step('Understood instantly, no AI call needed')
    return { ...base, provider: 'instant', plan: instantPlan(quick) }
  }
  step('Reading the transcript, shots and speakers')
  if (config.llm.id === 'none') {
    step('Planning the edit with the built-in planner')
    step('Checking each edit against the current timeline')
    return { ...base, plan: rulesFallback(ix, st, instruction, prefs) }
  }
  const noWords = ix.source === 'segments' || !ix.words.length || ix.words.every(w => w.text === '(speech)')
  // with no words but described frames, the AI can still work from what's on screen
  if (noWords && !ix.frames?.length) {
    step('No word transcript yet, using the built-in planner')
    return {
      ...base,
      plan: rulesFallback(
        ix,
        st,
        instruction,
        prefs,
        'This recording has no word-level transcript yet, so the AI can’t read it.',
      ),
    }
  }
  if (noWords) step('No words to read, working from what’s on screen')
  const tr = noWords
    ? {
        text: 'Transcript: none. This recording has no word transcript, so use only the What’s on screen list and times (cutRanges, moments with "at"). Do not use sentence numbers.',
        shownUntil: -1,
        truncated: false,
      }
    : transcriptForModel(ix, st, config.llm.contextWords)
  const library = BROLL_LIBRARY.map(a => `${a.id}: ${a.desc} (${(a.dur / 1000).toFixed(1)}s)`).join('\n')
  const au = st.audio ?? { studio: false, music: null, musicVol: 0.5 }
  const sound = `Studio sound is ${au.studio ? 'on' : 'off'}. Music: ${au.music ? `${MUSIC_LIBRARY.find(m => m.id === au.music)?.name ?? au.music} at ${Math.round(au.musicVol * 100)}%` : 'none'}.`
  const fxNow = `Transitions: ${st.fx?.transAll ? `${transitionInfo(st.fx.transAll)?.label} on every cut` : 'plain cuts'}. Colour look: ${lookInfo(st.fx?.look)?.label ?? 'original'}. ${st.texts?.length ? `Text on screen: ${st.texts.map(t => `${t.kind} "${t.text}" at ${fmt(t.at)}`).join(', ')}.` : 'No text on screen.'}`
  const cap = `${sound} ${fxNow} Captions are ${
    st.cap.on
      ? `on, style ${st.cap.style}${
          Object.keys(st.cap.look ?? {}).length
            ? ` customised (${Object.entries(st.cap.look!)
                .map(([k, v]) => `${k} ${v}`)
                .join(', ')})`
            : ''
        }`
      : 'off'
  }. ${st.markers.length ? `Chapter markers: ${st.markers.map(m => `${m.label} at ${fmt(m.at)}`).join(', ')}.` : 'No chapter markers yet.'} ${st.shorts.length ? `Shorts already made: ${st.shorts.map(x => `"${x.title}"`).join(', ')}.` : ''}`
  const fStep = ix.frameStep ?? 4000
  const frames = ix.frames ?? []
  const every = Math.max(1, Math.ceil(frames.length / 240))
  const seen = frames.length
    ? `What's on screen (one frame every ${Math.round((fStep * every) / 1000)} s):\n${frames
        .filter((_, i) => i % every === 0)
        .map(f => `[${fmt(f.t)}] ${f.text}`)
        .join('\n')}\n\n`
    : ''
  const past = history
    .slice(-8)
    .map(t => `${t.role === 'user' ? 'Creator' : 'You'}: ${t.text.replace(/\s+/g, ' ').slice(0, 300)}`)
    .join('\n')
  const firstWords = (r: { s: number; e: number }) =>
    ix.words
      .filter(w => w.s >= r.s && w.s < r.e && w.text !== '(speech)')
      .slice(0, 8)
      .map(w => w.text)
      .join(' ') || '(no speech)'
  const clips = clipsForModel(st, firstWords)
  const camList = st.cams?.angles.length
    ? `Camera angles: main (the original recording), ${st.cams.angles.map(a => `"${a.name}" (covers ${fmt(a.offset)}–${fmt(a.offset + a.dur)})`).join(', ')}. ${st.cams.cuts.length ? `${st.cams.cuts.length} switches so far.` : 'No switches yet.'}\n\n`
    : ''
  const user = `Recording: ${fmt(ix.duration)} long, ${ix.sentences.length} sentences, ${fmt(seqLen(st))} after the current edit.\n${cap}\n\nB-roll library:\n${library}\n\n${clips ? clips + '\n\n' : ''}${camList}${seen}${tr.text}\n\n${past ? `Earlier in this conversation:\n${past}\n\n` : ''}Instruction from the creator: “${instruction}”\n\nReply with the JSON object only.`
  const messages = [
    { role: 'system' as const, content: systemPrompt(prefs) },
    { role: 'user' as const, content: user },
  ]
  const usage = { input: 0, output: 0 }
  let llmMs = 0
  let used = { id: config.llm.id as string, label: config.llm.label, model: config.llm.model }
  const track = (r: {
    usage: { input: number; output: number } | null
    ms: number
    provider: typeof used
  }) => {
    if (r.usage) {
      usage.input += r.usage.input
      usage.output += r.usage.output
    }
    llmMs += r.ms
    used = r.provider
  }
  try {
    step(`Planning the edit with ${config.llm.label}`)
    const first = await chatJSON(messages)
    track(first)
    step('Checking each edit against the current timeline')
    let { plan, errors } = toPlan(ix, st, log, first.data ?? {}, tr.shownUntil)
    if (errors.length) {
      step(`Repairing ${errors.length} edit${errors.length > 1 ? 's' : ''} that failed checks`)
      try {
        const second = await chatJSON([
          ...messages,
          { role: 'assistant', content: first.text },
          {
            role: 'user',
            content: `These proposals failed the program's checks:\n${errors.slice(0, 25).join('\n')}\nReply with the complete corrected JSON object (all edits, not only the fixed ones).`,
          },
        ])
        track(second)
        const repaired = toPlan(ix, st, log, second.data ?? {}, tr.shownUntil)
        plan = { ...repaired.plan, adjusted: Math.max(0, errors.length - repaired.errors.length) }
      } catch (e) {
        // keep the edits that did pass; the repair round is a bonus, not a requirement
        plan = {
          ...plan,
          note: `${errors.length} proposal${errors.length > 1 ? 's' : ''} failed checks and ${errors.length > 1 ? 'were' : 'was'} left out.`,
        }
        console.warn('[agent] repair round failed:', (e as Error).message)
      }
    }
    // the model promised edits but none survived (or it forgot the switch): the rules know this request, so use them
    if (
      !planHasEdits(plan) &&
      !plan.answer &&
      !plan.moments?.length &&
      !plan.publish &&
      !intentIsEmpty(parseIntent(instruction))
    ) {
      const rules = rulesFallback(ix, st, instruction, prefs)
      if (planHasEdits(rules)) {
        step('Filling in the plan with the built-in planner')
        plan = { ...rules, summary: plan.summary || rules.summary }
      }
    }
    if (tr.truncated)
      plan = {
        ...plan,
        note: [
          plan.note,
          `The transcript was trimmed to fit ${used.label}'s free limits; fillers, pauses and retakes still apply to the whole recording.`,
        ]
          .filter(Boolean)
          .join(' '),
      }
    if (used.id !== config.llm.id)
      plan = {
        ...plan,
        note: [plan.note, `${config.llm.label} was busy, so ${used.label} answered instead.`]
          .filter(Boolean)
          .join(' '),
      }
    return { plan, provider: used.id, model: used.model, usage, llmMs }
  } catch (e) {
    const err = e as Error
    const why = e instanceof LlmError ? err.message : `The AI provider failed (${err.message}).`
    console.warn(`[agent] ${config.llm.label} failed, falling back to rules:`, err.message)
    step('AI provider unavailable, using the built-in planner')
    return {
      plan: rulesFallback(ix, st, instruction, prefs, why),
      provider: 'rules',
      model: null,
      usage: usage.input ? usage : null,
      llmMs,
      error: err.message,
    }
  }
}
