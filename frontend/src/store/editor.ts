import { create } from 'zustand'
import { toast } from 'sonner'
import { buildPlan, intentIsEmpty, parseIntent, planHasEdits, RULES_HELP, type Plan } from '../lib/agent'
import {
  capEdits,
  replayNow,
  seqDur,
  srcToTl,
  tlToSrc,
  keptIn,
  type NewOp,
  type OpRecord,
  type Range,
  type TimelineState,
} from '../lib/timeline'
import { loadIndex, SAMPLE_RAW, SENTS, snippet, WORDS } from '../lib/sample'
import { clone, fmt } from '../lib/format'
import { ApiError, clientId, onEvent, req, subscribe } from '../lib/api'
import { useSession } from '../lib/session'
import { quickPlan } from '../../../shared/quick'
import { LANGUAGES, lookInfo, transitionInfo } from '../../../shared/fx'
import { INDEX } from '../lib/sample'
import { activeChanges, describeUndo } from '../../../shared/undo'
import { similarTo } from '../../../shared/similar'
import { reviewEdit, type Issue } from '../../../shared/review'
import { arrangeOps } from '../../../shared/arrange'
import { applyOp, validateOp } from '../../../shared/timeline'

export interface ChatMsg {
  id: string
  role: 'user' | 'agent'
  kind?: 'text' | 'working' | 'plan' | 'run' | 'discarded' | 'answer' | 'review'
  /** the self-check after an edit: what looks wrong, and which of those were fixed */
  review?: Issue[]
  fixed?: string[]
  /** true when the message came from the microphone */
  voice?: boolean
  text?: string
  steps?: string[]
  plan?: Plan
  preview?: boolean
  runId?: string
  runN?: number
  provider?: string
}
export interface Snapshot {
  name: string
  v: number
  state: TimelineState
  at: number
}
export type Selection =
  { kind: 'clip'; s: number; e: number; multi?: Range[] } | { kind: 'broll'; id: string } | null

interface Persisted {
  log: OpRecord[]
  cursor: number
  snaps: Snapshot[]
  chat: ChatMsg[]
  runN: number
  opN: number
  title: string
}
export interface Member {
  id: string
  name: string
  email?: string
  role: 'owner' | 'editor'
}
export interface Peer {
  client: string
  id: string
  name: string
  seq: string
  t: number | null
  sel: (number | null)[] | null
  playing: boolean
  ai: { state: string; text: string; t: number | null } | null
  at: number
}
/** a shared project: more than one person on it */
export const isShared = (s: { members: Member[] }) => s.members.length > 1
export const peerColor = (id: string) =>
  `hsl(${[...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7)} 75% 62%)`

interface EditorStore extends Persisted {
  projectId: string | null
  status: 'idle' | 'loading' | 'ready' | 'error'
  loadError: string | null
  /** ar: the recording's width / height once its video has loaded (a montage can be vertical or square) */
  media: { proxy: string | null; poster: string | null; synthetic: boolean; ar?: number }
  tl: TimelineState
  reverted: Set<string>
  seq: string
  sel: Selection
  selWords: { a: number; b: number } | null
  hlRun: string | null
  busy: boolean
  /** bumps when frame notes (what's on screen) arrive for the open project */
  visionRev: number
  /** the project is open while processing continues: what step, how far, and how far the transcript reaches */
  processing: { step: string; progress: number; upto: number } | null
  /** shared projects: the people on it, who is here now (one entry per open window), and the AI's cursor */
  members: Member[]
  me: string | null
  peers: Record<string, Peer>
  aiCursor: { t: number; label: string } | null
  walkAi: (records: OpRecord[]) => void
  setMembers: (m: Member[]) => void
  syncing: number
  marks: { in: number | null; out: number | null }
  ranges: () => Range[]
  openDemo: () => void
  openRemote: (id: string) => Promise<void>
  commit: (ops: NewOp[], opts?: { silent?: boolean }) => void
  undo: () => void
  redo: () => void
  goto: (v: number) => void
  setSeq: (s: string) => void
  setSel: (s: Selection) => void
  setSelWords: (w: { a: number; b: number } | null) => void
  setHlRun: (r: string | null) => void
  setTitle: (t: string) => void
  setMarks: (m: Partial<{ in: number | null; out: number | null }>) => void
  cutTimelineRange: (a: number, b: number, label: string) => void
  /** at: the source time the creator meant by "that" (where the playhead was when they started speaking) */
  /** captions in another language (null: back to the original); resolves false if it failed */
  translateCaptions: (lang: string | null) => Promise<boolean>
  send: (text: string, opts?: { voice?: boolean; at?: number }) => void
  jumpTo: (src: number) => void
  addChapters: (chapters: { at: number; label: string }[]) => void
  applyPlan: (msgId: string) => void
  discardPlan: (msgId: string) => void
  togglePreview: (msgId: string) => void
  togglePlanItem: (msgId: string, idx: number) => void
  revertRun: (runId: string) => void
  /** check the edit for mistakes; posts a review card in the chat. Returns how many issues it found */
  reviewNow: (why?: 'after-run' | 'asked') => number
  fixIssues: (msgId: string, ids: string[]) => void
  saveSnapshot: (name: string) => void
  restoreSnapshot: (i: number) => void
  reset: (title?: string) => void
}

const DEMO_KEY = 'cutline-editor-v4' // v4: the demo episode got a real voice track with new word timings
const DEFAULT_TITLE = 'Episode 14, home studio on a budget'
const chatKey = (pid: string | null) => `cutline-chat:${pid ?? 'demo'}`
const uid = () => Math.random().toString(36).slice(2, 9)
const EMPTY_P: Persisted = { log: [], cursor: 0, snaps: [], chat: [], runN: 0, opN: 0, title: DEFAULT_TITLE }
function loadDemo(): Persisted {
  try {
    const d = JSON.parse(localStorage.getItem(DEMO_KEY) || 'null')
    if (d) return fixChat(d)
  } catch {
    /* ignore */
  }
  return { ...EMPTY_P }
}
const fixChat = <T extends { chat: ChatMsg[] }>(d: T) => ({
  ...d,
  chat: d.chat.map(m =>
    m.kind === 'working'
      ? { ...m, kind: 'text' as const, text: 'That plan was interrupted. Send the instruction again.' }
      : m,
  ),
})

const initial = loadDemo()
const r0 = replayNow(initial.log, initial.cursor)
let chain: Promise<unknown> = Promise.resolve() // server writes are serialised so baseHead is always right
let serverHead = 0
let unsubWs: (() => void) | null = null

export const useEditor = create<EditorStore>((set, get) => {
  const recompute = (patch: Partial<EditorStore> = {}) => {
    const s = { ...get(), ...patch }
    const { state, reverted } = replayNow(s.log, s.cursor)
    const seq = s.seq !== 'main' && !state.shorts.find(x => x.id === s.seq) ? 'main' : s.seq
    set({ ...patch, tl: state, reverted, seq })
    persist()
  }
  const persist = () => {
    const { log, cursor, snaps, chat, runN, opN, title, projectId } = get()
    try {
      if (projectId) localStorage.setItem(chatKey(projectId), JSON.stringify({ chat, runN }))
      else localStorage.setItem(DEMO_KEY, JSON.stringify({ log, cursor, snaps, chat, runN, opN, title }))
    } catch {
      /* ignore */
    }
  }
  const updateMsg = (id: string, patch: Partial<ChatMsg>) => {
    set({ chat: get().chat.map(m => (m.id === id ? { ...m, ...patch } : m)) })
    persist()
  }
  /** Queue a server write; on failure roll back to what the server has. */
  const remote = (label: string, fn: () => Promise<void>) => {
    if (!get().projectId) return
    set({ syncing: get().syncing + 1 })
    chain = chain
      .then(fn)
      .catch(async (e: unknown) => {
        const err = e as ApiError
        toast.error(err.status === 409 ? 'Timeline changed elsewhere' : `Couldn’t save: ${label}`, {
          description: err.message,
        })
        await get().openRemote(get().projectId!)
      })
      .finally(() => set({ syncing: Math.max(0, get().syncing - 1) }))
  }
  const pushHead = (head: number) =>
    remote('undo', async () => {
      await req('PATCH', `/projects/${get().projectId}/head`, { head, clientId })
      serverHead = head
    })

  return {
    ...initial,
    projectId: null,
    status: 'ready',
    loadError: null,
    media: { proxy: null, poster: null, synthetic: true },
    tl: r0.state,
    reverted: r0.reverted,
    seq: 'main',
    sel: null,
    selWords: null,
    hlRun: null,
    busy: false,
    syncing: 0,
    visionRev: 0,
    processing: null,
    members: [],
    me: null,
    peers: {},
    aiCursor: null,
    marks: { in: null, out: null },

    ranges: () => {
      const s = get()
      if (s.seq === 'main') return s.tl.v1
      return s.tl.shorts.find(x => x.id === s.seq)?.ranges ?? s.tl.v1
    },

    openDemo: () => {
      unsubWs?.()
      unsubWs = null
      loadIndex(SAMPLE_RAW)
      const d = loadDemo()
      set({
        ...d,
        projectId: null,
        status: 'ready',
        loadError: null,
        members: [],
        me: null,
        peers: {},
        aiCursor: null,
        processing: null,
        media: { proxy: null, poster: null, synthetic: true },
        seq: 'main',
        sel: null,
        selWords: null,
        hlRun: null,
        busy: false,
        marks: { in: null, out: null },
      })
      recompute()
    },
    openRemote: async id => {
      const first = get().projectId !== id
      if (first)
        set({ status: 'loading', loadError: null, projectId: id, members: [], peers: {}, aiCursor: null })
      try {
        const d = await req(`GET`, `/projects/${id}`)
        if (!d.index) {
          set({
            status: 'error',
            loadError:
              d.project.status === 'failed'
                ? (d.project.error ?? 'Indexing failed.')
                : 'This project is still being indexed.',
          })
          return
        }
        loadIndex(d.index)
        const mem = await req('GET', `/projects/${id}/members`).catch(() => null)
        if (mem) set({ members: mem.members, me: mem.you })
        const processing =
          d.project.status !== 'ready' && d.project.status !== 'failed'
            ? {
                step: d.project.job?.step ?? 'processing',
                progress: d.project.job?.progress ?? 0,
                upto: d.index.partial?.upto ?? 0,
              }
            : null
        serverHead = d.head
        let local = { chat: [] as ChatMsg[], runN: 0 }
        try {
          local = fixChat(JSON.parse(localStorage.getItem(chatKey(id)) || '{"chat":[],"runN":0}'))
        } catch {
          /* ignore */
        }
        const runN = Math.max(
          local.runN,
          ...d.ops.map((o: OpRecord) => Number(o.runId?.replace(/\D/g, '') || 0)),
        )
        set({
          projectId: id,
          title: d.project.title,
          log: d.ops,
          cursor: d.head,
          snaps: d.snapshots,
          opN: d.ops.length,
          chat: first ? local.chat : get().chat,
          runN,
          status: 'ready',
          processing,
          media: { proxy: d.media.proxy, poster: d.media.poster, synthetic: d.project.synthetic },
          ...(first
            ? { seq: 'main', sel: null, selWords: null, hlRun: null, marks: { in: null, out: null } }
            : {}),
        })
        recompute()
        // a brand-new project starts with the caption style chosen in Settings
        const pref = useSession.getState().user?.settings?.captionStyle
        if (first && d.ops.length === 0 && pref && pref !== get().tl.cap.style)
          get().commit(
            [{ type: 'captionStyle', author: 'user', label: `Caption style: ${pref}`, p: { style: pref } }],
            { silent: true },
          )
        if (first) {
          subscribe(id)
          unsubWs?.()
          unsubWs = onEvent(m => {
            if (m.projectId !== get().projectId) return
            // the vision pass finished: what's on screen becomes searchable without reloading
            if (m.type === 'frames') {
              INDEX.frames = m.frames
              INDEX.frameStep = m.step
              set({ visionRev: get().visionRev + 1 })
              toast.success('Frames analysed', {
                description: 'Search what’s on screen in Media, or ask the AI about it.',
              })
              return
            }
            // still processing: progress, then the transcript filling in, then done
            if (m.type === 'job' && m.job?.type === 'ingest' && get().processing) {
              set({
                processing: {
                  ...get().processing!,
                  step: m.job.step ?? 'processing',
                  progress: m.job.progress ?? 0,
                },
              })
              return
            }
            if (m.type === 'index') {
              void req('GET', `/projects/${id}`)
                .then(d => {
                  if (get().projectId !== id || !d.index) return
                  loadIndex(d.index)
                  recompute({
                    processing: m.partial
                      ? { ...(get().processing ?? { step: 'transcript', progress: 0 }), upto: m.upto ?? 0 }
                      : null,
                  })
                  if (!m.partial)
                    toast.success('Processing finished', {
                      description: 'The full transcript is in. Everything you edited meanwhile is kept.',
                    })
                })
                .catch(() => {})
              return
            }
            if (m.type === 'project' && m.fields?.status === 'failed') {
              set({ processing: null })
              toast.error('Processing failed', { description: m.fields.error ?? undefined })
              return
            }
            // people on a shared project: cursors, arrivals, leaving
            if (m.type === 'presence') {
              if (m.client !== clientId)
                set({
                  peers: {
                    ...get().peers,
                    [m.client]: {
                      ...m.user,
                      client: m.client,
                      seq: m.seq,
                      t: m.t,
                      sel: m.sel,
                      playing: m.playing,
                      ai: m.ai,
                      at: Date.now(),
                    },
                  },
                })
              return
            }
            if (m.type === 'presence-leave') {
              const ps = { ...get().peers }
              for (const k of Object.keys(ps))
                if (ps[k].id === m.user.id && (!m.client || k === m.client)) delete ps[k]
              set({ peers: ps })
              return
            }
            if (m.type === 'removed' || (m.type === 'members' && m.removed && m.removed === get().me)) {
              if (get().status === 'error') return
              set({ status: 'error', loadError: 'You were removed from this project.', peers: {} })
              toast.error('You were removed from this project', {
                description: 'The owner stopped sharing it with you.',
              })
              return
            }
            if (m.type === 'members') {
              // someone else was removed: their cursor goes now, not on the next reload
              if (m.removed) {
                const ps = { ...get().peers }
                for (const k of Object.keys(ps)) if (ps[k].id === m.removed) delete ps[k]
                set({ members: m.members, peers: ps })
                return
              }
              set({ members: m.members })
              return
            }
            if (m.clientId === clientId) return
            if (m.type === 'ops' || m.type === 'head') {
              const who = m.by && m.by.id !== get().me ? m.by.name : null
              toast(
                who
                  ? `${who}: ${m.records?.[0]?.label ?? 'edited'}${m.records?.length > 1 ? ` (+${m.records.length - 1})` : ''}`
                  : 'Updated from another window',
              )
              void get()
                .openRemote(id)
                .then(() => {
                  if (m.records?.some((r: OpRecord) => r.author === 'agent')) get().walkAi(m.records)
                })
            }
          })
        }
      } catch (e) {
        set({ status: 'error', loadError: (e as Error).message })
      }
    },

    commit: (ops, opts) => {
      const s = get()
      const before = { log: s.log, cursor: s.cursor }
      const log = s.log.slice(0, s.cursor)
      let opN = s.opN
      ops.forEach(o => {
        opN++
        log.push({ ...o, id: 'op' + opN + uid(), version: log.length + 1, at: Date.now() } as OpRecord)
      })
      recompute({ log, cursor: log.length, opN })
      if (!opts?.silent && ops.length === 1 && ops[0].author === 'user') {
        const o = ops[0]
        // "do more like this": a cut by hand looks for the same kind of moment elsewhere
        const like =
          o.type === 'cut' && !o.runId && s.seq === 'main' && INDEX
            ? similarTo(o.p, INDEX, get().tl.v1)
            : null
        if (like && like.ranges.length) {
          const n = like.ranges.length
          toast(o.label, {
            description: `Found ${n} ${like.label}.`,
            duration: 9000,
            cancel: { label: 'Undo', onClick: () => get().undo() },
            action: {
              label: `Cut ${n} more`,
              onClick: () => {
                const runId = 'like' + Date.now().toString(36)
                get().commit(
                  like.ranges.map(
                    r =>
                      ({
                        type: 'cut',
                        author: 'user',
                        runId,
                        label: `More like this: ${like.label}`,
                        p: r,
                      }) as NewOp,
                  ),
                  { silent: true },
                )
                toast.success(`Cut ${n} more like it`, {
                  description: 'One undo brings them all back.',
                  action: { label: 'Undo', onClick: () => get().undo() },
                })
              },
            },
          })
        } else if (like?.kind === 'ai' && like.example.split(' ').length >= 4) {
          toast(o.label, {
            description: 'Want the AI to find more moments like this one?',
            duration: 7000,
            cancel: { label: 'Undo', onClick: () => get().undo() },
            action: {
              label: 'Find more like this',
              onClick: () =>
                get().send(`Find more moments like the one I just cut (“${like.example}”) and cut them too`),
            },
          })
        } else toast(o.label, { action: { label: 'Undo', onClick: () => get().undo() }, duration: 2600 })
      }
      if (s.projectId && isShared(s)) {
        // shared: append after whatever the others did meanwhile; if they did something, reload to see it
        const pid = s.projectId
        remote(ops[0].label, async () => {
          const r = await req('POST', `/projects/${pid}/ops`, {
            baseHead: before.cursor,
            ops,
            clientId,
            rebase: true,
          })
          if (r.head !== before.cursor + ops.length) {
            serverHead = r.head
            await get().openRemote(pid)
            return
          }
          serverHead = r.head
          const cur = get()
          set({ log: cur.log.map(o => r.records.find((x: OpRecord) => x.version === o.version) ?? o) })
        })
        return
      }
      if (s.projectId)
        remote(ops[0].label, async () => {
          const base = serverHead
          if (base !== before.cursor)
            await req('PATCH', `/projects/${s.projectId}/head`, { head: before.cursor, clientId })
          const r = await req('POST', `/projects/${s.projectId}/ops`, {
            baseHead: before.cursor,
            ops,
            clientId,
          })
          serverHead = r.head
          // adopt server ids so later ops reference the same records
          const cur = get()
          const fixed = cur.log.map(o => {
            const rec = r.records.find((x: OpRecord) => x.version === o.version)
            return rec ?? o
          })
          set({ log: fixed })
        })
    },
    undo: () => {
      const s = get()
      if (!s.cursor) return
      if (s.projectId && isShared(s)) {
        // shared: take back your own latest change with a revert, so nobody else's work is touched
        const mine = activeChanges(s.log, s.cursor).find(c =>
          c.ids.every(i => {
            const o = s.log.find(x => x.id === i)
            return !o?.by || o.by === s.me
          }),
        )
        if (!mine) {
          toast('Nothing of yours to undo')
          return
        }
        get().commit(
          [
            mine.runId
              ? ({
                  type: 'revertRun',
                  author: 'user',
                  runId: null,
                  label: `Took back: ${mine.label}`,
                  p: { runId: mine.runId },
                } as NewOp)
              : ({
                  type: 'revertOps',
                  author: 'user',
                  runId: null,
                  label: `Took back: ${mine.label}`,
                  p: { ids: mine.ids },
                } as NewOp),
          ],
          { silent: true },
        )
        toast(`Undid your change: ${mine.label}`, { description: 'Other people’s edits stay as they are.' })
        return
      }
      let c = s.cursor
      const last = s.log[c - 1]
      if (last.runId) {
        while (c > 0 && s.log[c - 1].runId === last.runId) c--
        toast('Undid the whole AI run', {
          description: 'Redo brings every edit back.',
          action: { label: 'Redo', onClick: () => get().redo() },
        })
      } else {
        c--
        toast(`Undid: ${last.label}`, { action: { label: 'Redo', onClick: () => get().redo() } })
      }
      recompute({ cursor: c })
      pushHead(c)
    },
    redo: () => {
      const s = get()
      if (s.cursor >= s.log.length) return
      if (isShared(s)) {
        toast('Redo isn’t available in a shared project', {
          description:
            'Undo there takes back your change as a new edit, so the history keeps everyone’s work.',
        })
        return
      }
      let c = s.cursor
      const nx = s.log[c]
      if (nx.runId) {
        while (c < s.log.length && s.log[c].runId === nx.runId) c++
      } else c++
      toast(`Redid: ${nx.runId ? 'AI run' : nx.label}`)
      recompute({ cursor: c })
      pushHead(c)
    },
    goto: v => {
      recompute({ cursor: v })
      pushHead(v)
      toast(`Viewing version ${v}`, { description: 'New edits will replace anything after it.' })
    },
    setSeq: seq => set({ seq, sel: null, selWords: null, marks: { in: null, out: null } }),
    setSel: sel => set({ sel }),
    setSelWords: selWords => set({ selWords }),
    setHlRun: hlRun => set({ hlRun }),
    setTitle: title => {
      set({ title })
      persist()
      const pid = get().projectId
      if (pid) remote('title', () => req('PATCH', `/projects/${pid}`, { title: title || 'Untitled' }))
    },
    setMarks: m => set({ marks: { ...get().marks, ...m } }),
    cutTimelineRange: (a, b, label) => {
      const r = get().tl.v1
      if (b - a < 40) return
      // a timeline range can span earlier cuts: cut each source piece it covers
      const ops: NewOp[] = []
      let acc = 0
      for (const iv of r) {
        const sp = iv.speed ?? 1
        const d = (iv.e - iv.s) / sp
        const x = Math.max(a, acc),
          y = Math.min(b, acc + d)
        if (y - x > 20)
          ops.push({
            type: 'cut',
            author: 'user',
            label,
            p: { s: Math.round(iv.s + (x - acc) * sp), e: Math.round(iv.s + (y - acc) * sp) },
          })
        acc += d
      }
      if (ops.length) get().commit(ops)
    },

    translateCaptions: async lang => {
      const s = get()
      if (!lang) {
        if (s.tl.cap.tr)
          s.commit([
            {
              type: 'captionTranslate',
              author: 'user',
              label: 'Captions back in the original language',
              p: { tr: null },
            },
          ])
        return true
      }
      const lines = SENTS.map(x => ({
        i: x.i,
        text:
          capEdits(s.tl, INDEX.sentences)[x.i] ??
          x.w
            .filter(w => w.text !== '(speech)')
            .map(w => w.text)
            .join(' '),
      })).filter(l => l.text.trim())
      try {
        const r = await req<{ lang: string; lines: Record<number, string>; missing: number }>(
          'POST',
          '/translate',
          { lang, lines },
        )
        get().commit([
          {
            type: 'captionTranslate',
            author: 'agent',
            label: `Captions translated to ${lang}`,
            p: { tr: { lang, lines: r.lines } },
          },
        ])
        if (r.missing) toast(`${r.missing} line${r.missing > 1 ? 's' : ''} kept in the original language`)
        return true
      } catch (e) {
        toast.error('Translation failed', { description: (e as Error).message })
        return false
      }
    },
    send: (raw, opts = {}) => {
      const text = raw.trim()
      const s = get()
      if (!text || s.busy) return
      // the conversation so far, so "do the same for the ending" or "undo that" make sense to the AI
      const history = s.chat
        .flatMap((m): { role: 'user' | 'agent'; text: string }[] => {
          if (m.role === 'user') return [{ role: 'user' as const, text: m.text ?? '' }]
          const t = m.plan ? [m.plan.answer, m.plan.summary].filter(Boolean).join(' ') : m.text
          return t && m.kind !== 'working'
            ? [
                {
                  role: 'agent' as const,
                  text:
                    t +
                    (m.kind === 'discarded'
                      ? ' (the creator discarded this plan)'
                      : m.kind === 'run'
                        ? ' (applied)'
                        : ''),
                },
              ]
            : []
        })
        .slice(-12)
      let chat = s.chat.map(m => (m.kind === 'plan' ? { ...m, kind: 'discarded' as const } : m))
      chat = [...chat, { id: uid(), role: 'user', text, voice: opts.voice }]
      const id = uid()
      chat.push({ id, role: 'agent', kind: 'working', steps: [] })
      set({ chat, busy: true })
      persist()
      const finish = (plan: Plan, provider?: string) => {
        set({ busy: false })
        if (planHasEdits(plan)) {
          updateMsg(id, { kind: 'plan', plan, preview: true, provider })
          // "Always show a plan first" switched off in Settings: apply straight away (still one undoable run)
          if (useSession.getState().user?.settings?.planFirst === false)
            setTimeout(() => get().applyPlan(id), 400)
        } else if (plan.answer || plan.moments?.length || plan.publish)
          updateMsg(id, { kind: 'answer', plan, provider })
        else
          updateMsg(id, {
            kind: 'text',
            text: plan.summary.includes(RULES_HELP.slice(0, 40))
              ? plan.summary
              : [
                  plan.note,
                  'Nothing left to change for that request: those parts of the timeline are already clean.',
                ]
                  .filter(Boolean)
                  .join(' '),
          })
      }
      // "Hindi captions", "translate the subtitles to Spanish", "captions back in English"
      const tm = text.match(
        /\b(?:translate (?:the )?(?:captions|subtitles) (?:in)?to|(?:captions|subtitles) in|caption it in)\s+([a-z]+)|\b([a-z]+) (?:captions|subtitles)\b/i,
      )
      const lang = tm && LANGUAGES.find(l => l.toLowerCase() === (tm[1] ?? tm[2]).toLowerCase())
      const backToOriginal =
        /\b(original|english) (captions|subtitles)|(captions|subtitles) (back )?(in|to) (the )?(original|english)/i.test(
          text,
        ) && !!s.tl.cap.tr
      if ((lang || backToOriginal) && text.length < 80) {
        updateMsg(id, {
          steps: [lang ? `Translating every caption line into ${lang}` : 'Switching captions back'],
        })
        get()
          .translateCaptions(lang ?? null)
          .then(ok => {
            set({ busy: false })
            updateMsg(id, {
              kind: 'text',
              text: ok
                ? lang
                  ? `Done: captions are now in ${lang}, in the player and in the export. Fix any line in the Captions tab, or say “captions back in English”.`
                  : 'Done: captions are back in the original language.'
                : 'I couldn’t translate the captions just now. Try again in a moment.',
            })
          })
        return
      }
      // "check my edit": the self-check, on demand
      if (
        /^(?:please\s+)?(?:check|review|proofread|qc|look over)\s+(?:my|the|this)\s+(?:edit|cut|video)\b|\bany (?:mistakes|problems|issues)\b/i.test(
          text,
        ) &&
        text.length < 80
      ) {
        set({ busy: false, chat: get().chat.filter(m => m.id !== id) })
        get().reviewNow('asked')
        return
      }
      // "undo the music change but keep the cuts": take back one change, keep everything after it
      const du = describeUndo(text, s.log, s.cursor)
      if (du) {
        set({ busy: false })
        if ('error' in du) {
          updateMsg(id, { kind: 'text', text: du.error + ' Plain “undo” takes back the last step.' })
          return
        }
        get().commit(du.ops, { silent: true })
        updateMsg(id, { kind: 'text', text: du.said + ' Press undo to bring it back.' })
        return
      }
      // "apply my brand", "use my brand kit"
      if (
        /\b(apply|use|add|put on)\b.{0,12}\bmy brand( kit)?\b|^my brand( kit)?$/i.test(text.trim()) &&
        text.length < 60
      ) {
        import('../components/editor/Brand').then(m => {
          set({ busy: false })
          updateMsg(id, { kind: 'text', text: m.applyBrand() })
        })
        return
      }
      // style and sound requests ("dissolves at the cuts", "make it cinematic", "pop captions in yellow") are
      // understood right here in a millisecond and applied at once: no network, no waiting, one undo
      const quick =
        s.seq === 'main' || !/\b(cut|remove|delete|drop|lose|kill|trim)\b/.test(text.toLowerCase())
          ? quickPlan(text, s.tl, {
              ix: INDEX,
              playheadSrc: opts.at ?? tlToSrc(s.ranges(), usePlayback.getState().t),
            })
          : null
      if (quick) {
        const list =
          quick.said.length > 1
            ? `${quick.said.slice(0, -1).join(', ')} and ${quick.said[quick.said.length - 1]}`
            : quick.said[0]
        const items = (quick.cuts ?? []).map(c => ({ group: 'Requested cuts', ...c }))
        const ms = items.reduce((a, x) => a + x.e - x.s, 0)
        const plan: Plan = {
          summary: `Done: ${list}.`,
          groups: items.length ? [{ name: 'Requested cuts', items, ms }] : [],
          shorts: [],
          items,
          total: items.length,
          ms,
          adjusted: 0,
          source: 'rules',
          extras: quick.extras,
        }
        set({ busy: false })
        updateMsg(id, { kind: 'plan', plan, preview: true, provider: 'instant' })
        setTimeout(() => get().applyPlan(id), 0)
        return
      }
      const fail = (e: unknown) => {
        set({ busy: false })
        updateMsg(id, { kind: 'text', text: `I couldn’t plan that: ${(e as Error).message}` })
      }
      const addStep = (step: string) => {
        const m = get().chat.find(x => x.id === id)
        if (m && m.kind === 'working' && !(m.steps ?? []).includes(step))
          updateMsg(id, { steps: [...(m.steps ?? []), step] })
      }
      if (s.projectId) {
        const off = onEvent(m => {
          if (m.type === 'agent.step' && m.requestId === id) addStep(m.step)
        })
        req('POST', `/projects/${s.projectId}/agent`, { instruction: text, requestId: id, history })
          .then(r => finish(r.plan, r.provider))
          .catch(fail)
          .finally(off)
        return
      }
      const st = useSession.getState().user?.settings ?? {}
      const prefs = { aggressiveness: st.aggressiveness, keepJokes: st.keepJokes }
      const local = () => {
        const intent = parseIntent(text)
        if (intentIsEmpty(intent)) {
          set({ busy: false })
          updateMsg(id, { kind: 'text', text: RULES_HELP })
          return
        }
        addStep('Checking each edit against the current timeline')
        setTimeout(() => finish(buildPlan(get().tl, intent, prefs), 'demo'), 300)
      }
      // the demo uses the real AI on the server when one is running; the rule planner in the browser otherwise
      if (!useSession.getState().serverUp) {
        addStep('Reading the transcript, shots and speakers')
        setTimeout(local, 500)
        return
      }
      const steps = [
        'Reading the transcript, shots and speakers',
        'Thinking about your request',
        'Writing timeline edits',
      ]
      let k = 0
      let done = false
      const tick = () => {
        if (done || k >= steps.length) return
        addStep(steps[k++])
        setTimeout(tick, 700 + Math.random() * 500)
      }
      tick()
      req('POST', '/demo/agent', { instruction: text, history, state: get().tl, prefs })
        .then(r => {
          done = true
          addStep('Checking each edit against the current timeline')
          setTimeout(() => finish(r.plan, r.provider), 250)
        })
        .catch((e: ApiError) => {
          done = true
          if (e.status === 429) fail(e)
          else local()
        })
    },
    jumpTo: src => {
      set({ seq: 'main' })
      const p = usePlayback.getState()
      p.setT(Math.max(0, srcToTl(get().tl.v1, src) - 600))
      p.setPlaying(true)
    },
    addChapters: chapters => {
      const have = get().tl.markers
      const ops: NewOp[] = chapters
        .filter(c => !have.some(m => Math.abs(m.at - c.at) < 1000))
        .map((c, i) => ({
          type: 'addMarker',
          author: 'agent',
          label: `Chapter “${c.label}”`,
          p: { id: 'ch' + uid() + i, at: c.at, label: c.label },
        }))
      if (!ops.length) {
        toast('Those chapters are already on the timeline')
        return
      }
      get().commit(ops, { silent: true })
      toast.success(`Added ${ops.length} chapter markers`, {
        action: { label: 'Undo', onClick: () => get().undo() },
      })
    },
    applyPlan: msgId => {
      const s = get()
      const m = s.chat.find(x => x.id === msgId)
      if (!m?.plan) return
      const runN = s.runN + 1
      const runId = 'run' + runN
      const items = m.plan.items.filter(x => x.on !== false)
      const ops: NewOp[] = items.map(x => ({
        type: 'cut',
        author: 'agent',
        runId,
        label: `${x.group}: “${snippet(x.s, x.e)}”`,
        p: { s: x.s, e: x.e },
      }))
      if (m.plan.shorts.length)
        ops.push({
          type: 'addShorts',
          author: 'agent',
          runId,
          label: `Created ${m.plan.shorts.length} Shorts`,
          p: { shorts: m.plan.shorts },
        })
      const x = m.plan.extras ?? {}
      if (x.arrange && (x.arrange.order?.length || x.arrange.speeds?.length)) {
        // the new order and speeds land after the cuts, so work them out against the timeline as it will be then
        const sim = clone(s.tl)
        ops.forEach((o, i) => {
          if (!validateOp(sim, o)) applyOp(sim, { ...o, id: 'sim' + i, version: 0, at: 0 } as any)
        })
        ops.push(...arrangeOps(sim, x.arrange, runId))
      }
      if (x.cams?.cuts)
        ops.push({
          type: 'setCams',
          author: 'agent',
          runId,
          label: `Cameras: ${x.cams.why}`,
          p: { cuts: x.cams.cuts },
        })
      if (x.captions?.on !== undefined)
        ops.push({
          type: 'captionsOn',
          author: 'agent',
          runId,
          label: x.captions.on ? 'Captions on' : 'Captions off',
          p: { on: x.captions.on },
        })
      if (x.captions?.style)
        ops.push({
          type: 'captionStyle',
          author: 'agent',
          runId,
          label: `Caption style: ${x.captions.style}`,
          p: { style: x.captions.style },
        })
      x.broll?.forEach((b, i) =>
        ops.push({
          type: 'addBroll',
          author: 'agent',
          runId,
          label: `B-roll: ${b.reason}`,
          p: { id: `b${runN}x${i}${uid()}`, asset: b.asset, anchor: b.at, dur: b.dur },
        }),
      )
      if (x.audio)
        ops.push({
          type: 'setAudio',
          author: 'agent',
          runId,
          label: [
            x.audio.studio !== undefined && (x.audio.studio ? 'Studio sound on' : 'Studio sound off'),
            x.audio.music !== undefined && (x.audio.music ? `Music: ${x.audio.music}` : 'Music removed'),
            x.audio.musicVol !== undefined && `Music level ${Math.round(x.audio.musicVol * 100)}%`,
          ]
            .filter(Boolean)
            .join(', '),
          p: x.audio,
        })
      if (x.captionLook && Object.keys(x.captionLook).length)
        ops.push({
          type: 'captionLook',
          author: 'agent',
          runId,
          label: `Caption look: ${Object.keys(x.captionLook).join(', ')}`,
          p: x.captionLook,
        })
      if (x.transitions)
        ops.push({
          type: 'setTransitionAll',
          author: 'agent',
          runId,
          label: x.transitions.kind
            ? `Transitions: ${transitionInfo(x.transitions.kind)?.label} on every cut`
            : 'Transitions removed',
          p: { kind: x.transitions.kind },
        })
      if (x.look)
        ops.push({
          type: 'setLook',
          author: 'agent',
          runId,
          label: `Colour look: ${lookInfo(x.look.look)?.label ?? 'original'}`,
          p: { look: x.look.look },
        })
      x.texts?.forEach((t, i) =>
        ops.push({
          type: 'addText',
          author: 'agent',
          runId,
          label: `${t.kind === 'lower' ? 'Lower third' : t.kind === 'title' ? 'Title' : 'Callout'} “${t.text}”`,
          p: { id: `tx${runN}x${i}${uid()}`, ...t },
        }),
      )
      x.chapters?.forEach((c, i) =>
        ops.push({
          type: 'addMarker',
          author: 'agent',
          runId,
          label: `Chapter “${c.label}”`,
          p: { id: `ch${runN}x${i}${uid()}`, at: c.at, label: c.label },
        }),
      )
      if (!ops.length) {
        toast('Nothing selected to apply')
        return
      }
      set({ runN, chat: s.chat.map(x => (x.id === msgId ? { ...x, kind: 'run', runId, runN } : x)) })
      get().commit(ops, { silent: true })
      get().walkAi(get().log.slice(-ops.length))
      toast.success(`Applied ${ops.length} edits as run ${runN}`, {
        description: 'One undo reverts all of them.',
        action: { label: 'Undo', onClick: () => get().undo() },
      })
      // then read the result back and say if anything looks like a mistake
      setTimeout(() => get().reviewNow('after-run'), 350)
    },
    walkAi: records => {
      // the AI as a visible collaborator: its cursor visits each place it changed, in order
      const v1 = get().tl.v1
      const spots: { t: number; label: string }[] = []
      for (const r of records) {
        const p: any = (r as any).p ?? {}
        const src =
          typeof p.s === 'number'
            ? p.s
            : typeof p.at === 'number'
              ? p.at
              : typeof p.anchor === 'number'
                ? p.anchor
                : null
        if (src == null) continue
        const t = srcToTl(v1, src)
        if (!spots.length || Math.abs(spots[spots.length - 1].t - t) > 300) spots.push({ t, label: r.label })
      }
      if (!spots.length) return
      const steps = spots.slice(0, 24)
      steps.forEach((sp, i) => setTimeout(() => set({ aiCursor: sp }), i * 380))
      setTimeout(
        () => {
          if (get().aiCursor === steps[steps.length - 1]) set({ aiCursor: null })
        },
        steps.length * 380 + 1600,
      )
    },
    setMembers: members => set({ members }),
    reviewNow: (why = 'asked') => {
      const s = get()
      if (s.seq !== 'main' || !INDEX) return 0
      const issues = reviewEdit(INDEX, s.tl)
      if (!issues.length && why === 'after-run') return 0
      const text = issues.length
        ? `I checked the result and found ${issues.length} thing${issues.length > 1 ? 's' : ''} worth fixing.`
        : 'I checked the edit: no half-words, flash frames, long silences, volume jumps or covered moments. It looks clean.'
      set({
        chat: [
          ...get().chat,
          {
            id: uid(),
            role: 'agent',
            kind: issues.length ? 'review' : 'text',
            text,
            review: issues,
            fixed: [],
          },
        ],
      })
      persist()
      return issues.length
    },
    fixIssues: (msgId, ids) => {
      const m = get().chat.find(x => x.id === msgId)
      if (!m?.review) return
      const todo = m.review.filter(i => ids.includes(i.id) && i.fix && !m.fixed?.includes(i.id))
      if (!todo.length) return
      const runId = 'fix' + Date.now().toString(36)
      get().commit(
        todo.flatMap(i => i.fix!.ops.map(o => ({ ...o, author: 'agent', runId }) as NewOp)),
        { silent: true },
      )
      updateMsg(msgId, { fixed: [...(m.fixed ?? []), ...todo.map(i => i.id)] })
      toast.success(todo.length > 1 ? `Fixed ${todo.length} things` : `Fixed: ${todo[0].title}`, {
        action: { label: 'Undo', onClick: () => get().undo() },
      })
    },
    discardPlan: msgId => updateMsg(msgId, { kind: 'discarded' }),
    togglePreview: msgId => {
      const m = get().chat.find(x => x.id === msgId)
      updateMsg(msgId, { preview: !m?.preview })
    },
    togglePlanItem: (msgId, idx) => {
      const m = get().chat.find(x => x.id === msgId)
      if (!m?.plan) return
      const items = m.plan.items.map((x, i) => (i === idx ? { ...x, on: x.on === false } : x))
      const groups = m.plan.groups.map(g => {
        const gi = g.items.map(it => items.find(x => x.s === it.s && x.e === it.e)!)
        return { ...g, items: gi }
      })
      updateMsg(msgId, { plan: { ...m.plan, items, groups } })
    },
    revertRun: runId => {
      const n = runId.replace(/\D/g, '')
      get().commit([{ type: 'revertRun', author: 'user', label: `Reverted AI run ${n}`, p: { runId } }], {
        silent: true,
      })
      toast(`Reverted run ${n}`, {
        description: 'Your later edits are kept.',
        action: { label: 'Undo', onClick: () => get().undo() },
      })
    },
    saveSnapshot: name => {
      const s = get()
      set({ snaps: [{ name, v: s.cursor, state: clone(s.tl), at: Date.now() }, ...s.snaps] })
      persist()
      if (s.projectId) remote('snapshot', () => req('POST', `/projects/${s.projectId}/snapshots`, { name }))
      toast.success(`Saved snapshot “${name}”`)
    },
    restoreSnapshot: i => {
      const sn = get().snaps[i]
      get().commit(
        [
          {
            type: 'setState',
            author: 'user',
            label: `Restored snapshot “${sn.name}”`,
            p: { state: sn.state },
          },
        ],
        { silent: true },
      )
      toast(`Restored “${sn.name}”`, { description: 'Saved as a new version, so you can undo it.' })
    },
    reset: title => {
      try {
        localStorage.removeItem(DEMO_KEY)
      } catch {
        /* ignore */
      }
      loadIndex(SAMPLE_RAW)
      set({
        ...EMPTY_P,
        title: title ?? DEFAULT_TITLE,
        projectId: null,
        seq: 'main',
        sel: null,
        selWords: null,
        hlRun: null,
        busy: false,
        marks: { in: null, out: null },
      })
      recompute()
    },
  }
})

export function runStatus(log: OpRecord[], cursor: number, reverted: Set<string>, runId: string) {
  const idx = log.findIndex(o => o.runId === runId)
  if (idx < 0 || idx >= cursor) return 'undone' as const
  return reverted.has(runId) ? ('reverted' as const) : ('applied' as const)
}

/* ---------- playback: separate store, updates every frame ---------- */
interface Playback {
  t: number
  playing: boolean
  rate: number
  skim: number | null
  loop: boolean
  setT: (t: number) => void
  setPlaying: (p: boolean) => void
  setRate: (r: number) => void
  setSkim: (t: number | null) => void
  setLoop: (l: boolean) => void
}
export const usePlayback = create<Playback>(set => ({
  t: 0,
  playing: false,
  rate: 1,
  skim: null,
  loop: false,
  setT: t => set({ t: Math.max(0, Math.min(t, seqDur(useEditor.getState().ranges()))) }),
  setPlaying: playing => set(playing ? { playing } : { playing, rate: 1 }),
  setRate: rate => set({ rate }),
  setSkim: skim => set({ skim }),
  setLoop: loop => set({ loop }),
}))

const EMPTY: never[] = []
export const pendingItems = (chat: ChatMsg[]) => {
  const m = chat.find(x => x.kind === 'plan' && x.preview)
  return m?.plan?.items.filter(x => x.on !== false) ?? EMPTY
}

/* ---------- helpers used by panels ---------- */
export function fillerOps(): NewOp[] {
  const tl = useEditor.getState().tl
  const out: NewOp[] = []
  WORDS.forEach(w => {
    if (!w.filler || !keptIn(tl.v1, (w.s + w.e) / 2)) return
    const nx = WORDS[w.i + 1]
    const e = nx && nx.sent === w.sent ? nx.s : w.e
    const L = out[out.length - 1] as any
    if (L && Math.abs(L.p.e - w.s) < 5) {
      L.p.e = e
      L.label = `Cut filler “${snippet(L.p.s, e)}”`
    } else out.push({ type: 'cut', author: 'user', label: `Cut filler “${w.text}”`, p: { s: w.s, e } })
  })
  return out
}
export const tlOf = (ms: number) => srcToTl(useEditor.getState().ranges(), ms)
export const srcOf = (t: number) => tlToSrc(useEditor.getState().ranges(), t)
export { fmt }
