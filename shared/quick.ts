// Instant commands: style and sound requests that need no reading of the transcript ("add dissolves at
// the cuts", "make it cinematic", "pop captions in yellow", "add lo-fi music") are understood here, in
// a millisecond, with no AI call. Anything this can't fully handle goes to the AI as usual.
import type { PlanExtras } from './planner'
import {
  captionPresets,
  LOOKS,
  resolveLook,
  TRANSITIONS,
  type CaptionLook,
  type CaptionPreset,
  type LookId,
  type TransitionKind,
} from './fx'
import type { TimelineState } from './timeline'
import type { MediaIndex } from './types'

const TRANS_WORDS: [RegExp, TransitionKind][] = [
  [/\b(dip|fade)s? (to|through) black\b/, 'dip'],
  [/\bflash(es)?\b|\bwhite flash/, 'flash'],
  [/\bzoom|punch[- ]?in/, 'zoom'],
  [/\bslides?\b|\bslide[- ]?in/, 'slide'],
  [/\bwipes?\b/, 'wipe'],
  [/\bblur(ry|s)?\b/, 'blur'],
  [/\bdissolves?\b|\bcross[- ]?fades?\b|\bfades?\b|\bsmooth\b|\bsoft\b/, 'dissolve'],
]
const LOOK_WORDS: [RegExp, LookId][] = [
  [/\bcinematic|\bfilm(ic)?\b|\bmovie|teal and orange|letterbox/, 'cinematic'],
  [/\bwarm(er)?\b|\bgolden/, 'warm'],
  [/\bcool(er)?\b|\bcold\b|\bblue(r)? tone/, 'cool'],
  [/\bvivid|\bpunchy colou?r|\bsaturat|\bpop(py)? colou?r|\bbright colou?r/, 'vivid'],
  [/\bvintage|\bretro|\bold[- ]school|\bfaded/, 'vintage'],
  [/\bblack and white|\bb ?& ?w\b|\bmono(chrome)?\b|\bgr[ae]yscale/, 'mono'],
]
const COLORS: [RegExp, string][] = [
  [/\byellow/, '#FFE14D'],
  [/\bgold/, '#FFD27A'],
  [/\bmint|\bgreen/, '#5CF2C3'],
  [/\b(sky )?blue|\bcyan/, '#7DD3FC'],
  [/\bpink/, '#FF5C93'],
  [/\bmagenta|\bpurple|\bviolet/, '#FF4FD8'],
  [/\borange/, '#FF7B3D'],
  [/\bred\b/, '#FF4D4D'],
  [/\bwhite/, '#FFFFFF'],
  [/\bcream|\boff[- ]white/, '#F4F1EA'],
]
const STYLE_WORDS: [RegExp, CaptionPreset][] = [
  [/\bkaraoke/, 'karaoke'],
  [/\bpop(py)?\b|\btik ?tok|\bhormozi|\bbouncy|\bshorts[- ]style|\breels?[- ]style/, 'pop'],
  [/\bneon|\bglow/, 'neon'],
  [/\bminimal|\belegant|\bserif|\bsubtle/, 'minimal'],
  [/\bboxed|\bbox(es)?\b|\bbackground|\bbroadcast/, 'boxed'],
  [/\bbold|\bbig\b|\blarge/, 'bold'],
  [/\bclean|\bplain|\bsimple/, 'clean'],
]
const word = (s: string) => s.toLowerCase().replace(/[“”"]/g, '"')

/** cuts: whole sentences to remove (source ms), for "cut that" while watching */
export interface QuickResult {
  extras: PlanExtras
  said: string[]
  cuts?: { s: number; e: number; reason: string }[]
}

export interface QuickCtx {
  st: TimelineState
  ix?: MediaIndex
  playheadSrc?: number
  quotes?: string[]
}
/** Understand one clause; false if it isn't a pure style, sound or text request. */
function clause(
  c: string,
  ctx: QuickCtx,
  ex: PlanExtras,
  said: string[],
  cuts: NonNullable<QuickResult['cuts']>,
): boolean {
  const st = ctx.st
  // "cut that" while watching: the sentence that was just playing
  if (
    /^(cut|remove|delete|drop|lose|kill|trim|get rid of) (that|this|it|that (bit|line|part|sentence)|the last (bit|line|part|sentence)|what (he|she|they|i|you) just said)( out)?$/.test(
      c,
    ) ||
    /^(cut|delete) (that|this)$/.test(c)
  ) {
    if (!ctx.ix || ctx.playheadSrc === undefined) return false
    const at = ctx.playheadSrc,
      S = ctx.ix.sentences
    const kept = (x: (typeof S)[number]) =>
      x.w.some(w => st.v1.some(iv => (w.s + w.e) / 2 >= iv.s && (w.s + w.e) / 2 < iv.e))
    // the sentence playing now, unless it only just started: then the one before it
    let k = -1
    for (let i = 0; i < S.length; i++) if (S[i].s <= at) k = i
    if (k > 0 && at - S[k].s < 700) k--
    while (k >= 0 && !kept(S[k])) k--
    if (k < 0) return false
    const nx = S[k + 1],
      s0 = S[k].s,
      e0 = nx ? Math.max(S[k].e, nx.s - 250) : S[k].e
    const words = S[k].w.map(w => w.text).join(' ')
    cuts.push({ s: s0, e: e0, reason: 'You said cut that' })
    said.push(`cut “${words.length > 48 ? words.slice(0, 46) + '…' : words}”`)
    return true
  }
  // text on screen: needs the words in quotes (or a speaker's name for a lower third)
  if (
    /\b(title|heading|lower[- ]third|name ?tag|callout|call-out|pop-?up text|text on screen|on-screen text)\b/.test(
      c,
    ) &&
    !/\btitle (ideas?|options?)|youtube|description|thumbnail/.test(c)
  ) {
    const kind = /lower|name ?tag/.test(c) ? 'lower' : /call-?out|pop-?up/.test(c) ? 'callout' : 'title'
    const q = c.match(/§(\d+)/)
    let text = q ? ctx.quotes?.[+q[1]] : undefined
    let sub: string | undefined
    let at: number | undefined
    if (kind === 'lower' && ctx.ix) {
      const spk = ctx.ix.speakers.find(sp =>
        new RegExp(`\\b${sp.name.toLowerCase().split(' ')[0]}\\b`).test(c),
      )
      if (spk) {
        text ??= spk.name
        const first = ctx.ix.sentences.find(
          x => x.spk === spk.id && st.v1.some(iv => x.s + 300 >= iv.s && x.s + 300 < iv.e),
        )
        if (first) at = first.s
        const role = c.match(
          /\b(?:as|role|the)\s+(host|guest|co-?host|presenter|interviewer|founder|ceo|producer)\b/,
        )
        if (role) sub = role[1][0].toUpperCase() + role[1].slice(1)
      }
    }
    if (!text) return false
    const start = st.v1[0]?.s ?? 0
    if (at === undefined)
      at =
        /\b(here|now|playhead|this point|this moment)\b/.test(c) && ctx.playheadSrc !== undefined
          ? ctx.playheadSrc
          : /\b(end|ending|outro)\b/.test(c)
            ? Math.max(start, (st.v1[st.v1.length - 1]?.e ?? 0) - 4000)
            : start
    ;(ex.texts ??= []).push({
      kind,
      text: text.slice(0, 120),
      sub,
      at: Math.round(at),
      dur: kind === 'title' ? 3000 : 4000,
    })
    said.push(`a ${kind === 'lower' ? 'lower third' : kind} “${text}”`)
    return true
  }
  const neg = /\b(no|remove|without|turn off|get rid of|delete|drop|kill|stop|disable|plain)\b/.test(c)
  // transitions
  if (
    /\btransitions?\b|\bbetween (the )?(cuts|shots|clips)|\bat (the |every |each )?cuts?\b|\bdissolves?\b|\bcross[- ]?fades?\b|\bdip to black\b/.test(
      c,
    ) &&
    !/\bcaption|subtitle/.test(c)
  ) {
    if (neg && !TRANS_WORDS.some(([re]) => re.test(c.replace(/\bplain\b/, '')) && !/\bsoft|smooth/.test(c))) {
      ex.transitions = { kind: null }
      said.push('plain cuts again, no transitions')
      return true
    }
    const k = TRANS_WORDS.find(([re]) => re.test(c))?.[1] ?? 'dissolve'
    ex.transitions = { kind: k }
    said.push(`a ${TRANSITIONS.find(t => t.id === k)!.label.toLowerCase()} on every cut`)
    return true
  }
  // captions
  if (/\bcaptions?\b|\bsubtitles?\b|\bsubs\b/.test(c)) {
    if (/\b(turn off|hide|remove|no|disable|without)\b/.test(c) && !/\bbox|background/.test(c)) {
      ex.captions = { ...(ex.captions ?? {}), on: false }
      said.push('captions off')
      return true
    }
    const look: Partial<CaptionLook> = {}
    let style: CaptionPreset | undefined
    for (const [re, id] of STYLE_WORDS)
      if (re.test(c)) {
        style = id
        break
      }
    // a colour next to "highlight" (or the spoken word) colours the highlight; otherwise the text
    const colorIn = (t: string) => COLORS.find(([re]) => re.test(t))?.[1]
    const hl = /highlight|active word|current word|spoken word/.test(c)
    const col = colorIn(c.replace(/white flash|black and white/g, ''))
    if (col) {
      if (hl) look.accent = col
      else look.color = col
    }
    if (/\btop\b/.test(c)) look.pos = 'top'
    else if (/\b(middle|centre|center)\b/.test(c)) look.pos = 'middle'
    else if (/\bbottom\b/.test(c)) look.pos = 'bottom'
    if (/\b(bigger|larger|huge|large)\b/.test(c)) look.size = 'L'
    else if (/\b(smaller|small|tiny)\b/.test(c)) look.size = 'S'
    if (/\b(upper ?case|all caps|capitals|caps)\b/.test(c)) look.upper = true
    else if (/\blower ?case|normal case|sentence case/.test(c)) look.upper = false
    const n = c.match(/\b(one|two|three|four|1|2|3|4) words?\b/)
    if (n) look.chunk = ({ one: 1, two: 2, three: 3, four: 4 } as Record<string, number>)[n[1]] ?? +n[1]
    if (/\bfull (line|sentence)s?|whole (line|sentence)s?/.test(c)) look.chunk = 0
    if (/\b(turn on|show|add|enable)\b/.test(c) && !st.cap.on)
      ex.captions = { ...(ex.captions ?? {}), on: true }
    if (style && style !== st.cap.style) ex.captions = { ...(ex.captions ?? {}), style }
    if (Object.keys(look).length) {
      // only the settings that would change
      const cur = resolveLook(style ?? st.cap.style, style ? {} : st.cap.look)
      const diff = Object.fromEntries(
        Object.entries(look).filter(([k, v]) => cur[k as keyof CaptionLook] !== v),
      ) as Partial<CaptionLook>
      if (Object.keys(diff).length) ex.captionLook = { ...(ex.captionLook ?? {}), ...diff }
    }
    if (!ex.captions && !ex.captionLook) return !!(style || Object.keys(look).length) // asked for what's already there
    said.push(
      [
        'captions',
        style && captionPresets.find(p => p.id === style)!.label.toLowerCase() + ' style',
        ex.captions?.on && 'on',
        look.color && 'new text colour',
        look.accent && 'new highlight colour',
        look.pos && `at the ${look.pos}`,
        look.size && (look.size === 'L' ? 'bigger' : 'smaller'),
        look.upper && 'in capitals',
        look.chunk !== undefined &&
          (look.chunk ? `${look.chunk} word${look.chunk > 1 ? 's' : ''} at a time` : 'full lines'),
      ]
        .filter(Boolean)
        .join(', ')
        .replace('captions, ', 'captions: '),
    )
    return true
  }
  // colour look
  if (
    /\bcolou?r|\bgrade|\blook\b|\bfilter|\btone|\bcinematic|\bvintage|\bblack and white|\bmonochrome|\bgr[ae]yscale|\bvivid|\bwarm(er)?\b|\bcool(er)?\b/.test(
      c,
    ) &&
    !/\bmusic|sound|audio/.test(c)
  ) {
    if (neg || /\boriginal colou?r|\bas shot|\bnatural colou?r/.test(c)) {
      ex.look = { look: null }
      said.push('original colours')
      return true
    }
    const id = LOOK_WORDS.find(([re]) => re.test(c))?.[1]
    if (!id) return false
    ex.look = { look: id }
    said.push(`the ${LOOKS.find(l => l.id === id)!.label.toLowerCase()} colour look`)
    return true
  }
  // sound
  if (/\bmusic|\bsoundtrack|\bbeat\b|\blo-?fi|\bambient/.test(c)) {
    const a = ex.audio ?? {}
    if (neg) {
      a.music = null
      said.push('no music')
    } else {
      if (/\blo-?fi|\bchill|\bwarm|\bupbeat|\bhappy|\bbeat/.test(c)) a.music = 'lofi'
      else if (/\bambient|\bcalm|\bsoft|\bquiet music|\bpeaceful|\bserious/.test(c)) a.music = 'ambient'
      else if (!st.audio?.music) a.music = 'lofi'
      if (/\blouder|\bup\b|\bmore music/.test(c)) a.musicVol = Math.min(1, (st.audio?.musicVol ?? 0.5) + 0.25)
      else if (/\bquieter|\bsofter|\blower|\bdown\b|\bless music/.test(c))
        a.musicVol = Math.max(0, (st.audio?.musicVol ?? 0.5) - 0.25)
      said.push(
        a.music
          ? `${a.music === 'lofi' ? 'warm lo-fi' : 'calm ambient'} music that dips under speech`
          : 'the music level changed',
      )
    }
    ex.audio = a
    return true
  }
  if (
    /\bstudio sound|\b(clean|fix|improve|enhance|polish)( up)? the (audio|sound|voice)|\b(audio|sound|voice) (clean ?up|polish)|\bremove (the )?(hiss|noise|rumble)/.test(
      c,
    )
  ) {
    ex.audio = { ...(ex.audio ?? {}), studio: !neg || /\bremove (the )?(hiss|noise|rumble)/.test(c) }
    said.push(ex.audio.studio ? 'Studio sound on' : 'Studio sound off')
    return true
  }
  return false
}

/** Every part of the instruction must be understood, or this returns null and the AI takes it. */
export function quickPlan(
  instruction: string,
  st: TimelineState,
  ctx: Omit<QuickCtx, 'st' | 'quotes'> = {},
): QuickResult | null {
  const quotes: string[] = []
  const text = word(
    instruction.replace(/["“”]([^"“”]{1,120})["“”]/g, (_m, q: string) => `§${quotes.push(q.trim()) - 1}`),
  )
    .replace(/^(please |can you |could you |i want (you )?to |let'?s |make it so )/, '')
    .replace(/[.!?]+$/, '')
  if (text.length > 160 || /\?|\bwhat\b|\bwhere\b|\bwhy\b|\bhow\b|\bwho\b/.test(text)) return null
  const parts = text
    .split(/\s*(?:,|;|\band then\b|\bthen\b|\band also\b|\balso\b|\bplus\b|\band\b(?! white))\s*/)
    .map(x => x.trim())
    .filter(Boolean)
  const ex: PlanExtras = {}
  const said: string[] = []
  const cuts: NonNullable<QuickResult['cuts']> = []
  // "pop captions in yellow and at the top": a clause without a subject belongs to the one before
  let topic = ''
  for (const p of parts) {
    const c: QuickCtx = { st, ...ctx, quotes }
    if (!clause(p, c, ex, said, cuts) && !(topic && clause(`${topic} ${p}`, c, ex, said, cuts))) return null
    topic = /caption|subtitle/.test(p)
      ? 'captions'
      : /transition|cuts/.test(p)
        ? 'transitions'
        : /music/.test(p)
          ? 'music'
          : topic
  }
  if (!Object.keys(ex).length && !cuts.length) return null
  return { extras: ex, said, ...(cuts.length ? { cuts } : {}) }
}
