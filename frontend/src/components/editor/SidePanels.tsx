import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Bookmark, ChevronRight, Loader2, Plus, Search } from 'lucide-react'
import { toast } from 'sonner'
import { req } from '../../lib/api'
import { useSession } from '../../lib/session'
import clsx from 'clsx'
import { useEditor, usePlayback } from '../../store/editor'
import { BROLL, SENTS, SRC_DUR, STATS } from '../../lib/sample'
import { keptIn, srcToTl, tlToSrc, type CaptionStyle, type OpRecord } from '../../lib/timeline'
import { OnScreen } from './OnScreen'
import { StyleMatch } from './StyleMatch'
import { MultiCam } from './MultiCam'
import { BROLL_CLIP, DEMO_MAIN, poster, rememberStock, type StockMeta } from './Preview'
import { isSample } from '../../lib/sample'
import { fmtShort, secs } from '../../lib/format'
import { Button, Pill } from '../ui'

/* ---------------- History ---------------- */
export function HistoryPanel() {
  const { log, cursor, reverted, snaps, goto, restoreSnapshot, saveSnapshot } = useEditor()
  const [open, setOpen] = useState<string | null>(null)
  const [naming, setNaming] = useState<string | null>(null)
  const groups = useMemo(() => {
    const g: { runId: string | null; ops: { o: OpRecord; i: number }[] }[] = []
    log.forEach((o, i) => {
      const L = g[g.length - 1]
      if (o.runId && L && L.runId === o.runId) L.ops.push({ o, i })
      else g.push({ runId: o.runId ?? null, ops: [{ o, i }] })
    })
    return g.reverse()
  }, [log])

  return (
    <div className="pb-10">
      <section className="p-4 border-b border-ink-700">
        <div className="flex items-center justify-between">
          <h3 className="text-[13px] font-semibold">Snapshots</h3>
          {naming === null && (
            <Button
              size="sm"
              variant="ghost"
              icon={<Plus size={14} />}
              onClick={() => setNaming(cursor ? `Version ${cursor}` : 'Before editing')}
            >
              Save
            </Button>
          )}
        </div>
        <AnimatePresence>
          {naming !== null && (
            <motion.form
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
              onSubmit={e => {
                e.preventDefault()
                if (naming.trim()) saveSnapshot(naming.trim())
                setNaming(null)
              }}
            >
              <div className="flex gap-2 mt-3">
                <input
                  autoFocus
                  value={naming}
                  onChange={e => setNaming(e.target.value)}
                  aria-label="Snapshot name"
                  className="flex-1 h-8 rounded-lg bg-ink-800 border border-ink-600 px-2.5 text-[13px] outline-none focus:border-accent-400"
                />
                <Button size="sm" variant="primary" type="submit">
                  Save
                </Button>
              </div>
            </motion.form>
          )}
        </AnimatePresence>
        {!snaps.length && naming === null && (
          <p className="mt-2 text-[12.5px] text-fog-400">
            Save one before a big change, then restore it any time.
          </p>
        )}
        <div className="mt-2 grid gap-1">
          {snaps.map((s, i) => (
            <motion.div
              key={s.at}
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              className="flex items-center gap-2 text-[13px] py-1"
            >
              <Bookmark size={14} className="text-accent-300" />
              <span className="flex-1 truncate">{s.name}</span>
              <span className="text-fog-500 text-[12px]">v{s.v}</span>
              <Button size="sm" variant="ghost" onClick={() => restoreSnapshot(i)}>
                Restore
              </Button>
            </motion.div>
          ))}
        </div>
      </section>
      <section className="pt-4">
        <h3 className="px-4 text-[13px] font-semibold">Every change, newest first</h3>
        <p className="px-4 text-[12.5px] text-fog-400 mb-2">
          Click a version to see the timeline at that point.
        </p>
        <div className="relative">
          <span className="absolute left-[29px] top-2 bottom-2 w-px bg-ink-700" />
          <AnimatePresence initial={false}>
            {groups.map(g => {
              const last = g.ops[g.ops.length - 1].i
              const undone = g.ops[0].i >= cursor
              const head = last === cursor - 1
              const isRun = !!g.runId
              const rev = isRun && reverted.has(g.runId!)
              const key = g.runId ?? g.ops[0].o.id
              return (
                <motion.div
                  key={key}
                  layout
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: undone ? 0.45 : 1, y: 0 }}
                  exit={{ opacity: 0 }}
                >
                  <div
                    className={clsx(
                      'relative grid grid-cols-[30px_1fr_auto] items-center gap-2 px-4 py-2 text-[13px] hover:bg-ink-800 cursor-pointer',
                      head && 'bg-ink-800',
                    )}
                    onClick={() => goto(last + 1)}
                  >
                    <span
                      className={clsx(
                        'relative z-10 w-[11px] h-[11px] rounded-full ml-2 ring-4 ring-ink-850',
                        isRun ? 'bg-accent-400' : 'bg-sky-400',
                        head && 'scale-125',
                      )}
                    />
                    <span className={clsx('truncate', rev && 'line-through text-fog-400')}>
                      {isRun
                        ? `AI run ${g.runId!.replace('run', '')}: ${g.ops.length} edits`
                        : g.ops[0].o.label}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="text-[11px] text-fog-500">v{last + 1}</span>
                      {isRun ? (
                        <button
                          aria-label="Show edits"
                          onClick={e => {
                            e.stopPropagation()
                            setOpen(open === key ? null : key)
                          }}
                          className="text-fog-400 hover:text-fog-100"
                        >
                          <motion.span animate={{ rotate: open === key ? 90 : 0 }} className="block">
                            <ChevronRight size={15} />
                          </motion.span>
                        </button>
                      ) : (
                        <Pill tone="user">You</Pill>
                      )}
                    </span>
                  </div>
                  <AnimatePresence>
                    {open === key && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="overflow-hidden"
                      >
                        <div className="pl-[52px] pr-4 pb-2 grid gap-1 text-[12px] text-fog-400">
                          {g.ops.map(x => (
                            <span key={x.o.id} className="truncate">
                              {x.o.label}
                            </span>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              )
            })}
          </AnimatePresence>
          <div
            className={clsx(
              'relative grid grid-cols-[30px_1fr_auto] items-center gap-2 px-4 py-2 text-[13px] hover:bg-ink-800 cursor-pointer',
              cursor === 0 && 'bg-ink-800',
            )}
            onClick={() => goto(0)}
          >
            <span className="relative z-10 w-[11px] h-[11px] rounded-full ml-2 ring-4 ring-ink-850 bg-fog-400" />
            <span>Original recording</span>
            <span className="text-[11px] text-fog-500">v0</span>
          </div>
        </div>
      </section>
    </div>
  )
}

/* ---------------- Stock footage (Pexels) ---------------- */
interface StockClip {
  id: string
  name: string
  dur: number
  thumb: string
  preview: string | null
  by: string
  url: string
}
function StockSearch() {
  const stock = useSession(s => s.stock)
  const online = useSession(s => s.serverUp)
  const { seq, tl, commit, opN } = useEditor()
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [clips, setClips] = useState<StockClip[] | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const last = useRef('')
  const search = async (e?: React.FormEvent) => {
    e?.preventDefault()
    const term = q.trim()
    if (term.length < 2 || busy) return
    last.current = term
    setBusy(true)
    try {
      const r = await req<{ clips: StockClip[] }>('GET', `/stock/search?q=${encodeURIComponent(term)}`)
      if (last.current === term) setClips(r.clips)
    } catch (err: any) {
      toast.error(err.message ?? 'Search failed')
    } finally {
      setBusy(false)
    }
  }
  const add = async (c: StockClip) => {
    if (seq !== 'main' || adding) return
    setAdding(c.id)
    try {
      await req('POST', `/stock/${c.id}`) // downloaded once on the server, then used by the player and the export
      const m: StockMeta = { name: c.name, thumb: c.thumb, by: c.by, url: c.url, dur: c.dur }
      rememberStock(c.id, m)
      const anchor = tlToSrc(tl.v1, usePlayback.getState().t)
      const dur = Math.min(6000, Math.max(1500, c.dur))
      commit([
        {
          type: 'addBroll',
          author: 'user',
          label: `Added stock B-roll “${c.name}”`,
          p: { id: 'b' + (opN + 1), asset: c.id, anchor, dur },
        },
      ])
      toast.success('Added at the playhead', { description: `Video by ${c.by} on Pexels` })
    } catch (err: any) {
      toast.error(err.message ?? 'Couldn’t add that clip')
    } finally {
      setAdding(null)
    }
  }
  return (
    <section>
      <h3 className="text-[13px] font-semibold mb-0.5">Stock footage</h3>
      <p className="text-[12px] text-fog-500 mb-2">
        Free clips from Pexels, searched by what you need: “coffee pouring”, “city at night”.
      </p>
      {!online || !stock ? (
        <div className="rounded-lg border border-dashed border-ink-600 px-3 py-2.5 text-[12px] text-fog-400 leading-snug">
          {online ? (
            <>
              Stock search is off. Add a free <b className="text-fog-200 font-medium">PEXELS_API_KEY</b> to{' '}
              <code className="text-fog-300">backend/.env</code> (get one at pexels.com/api), then restart the
              server.
            </>
          ) : (
            'Stock search needs the Cutline server running.'
          )}
        </div>
      ) : (
        <>
          <form onSubmit={search} className="flex gap-1.5">
            <label className="relative flex-1">
              <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-fog-500" />
              <input
                value={q}
                onChange={e => setQ(e.target.value)}
                placeholder="Search clips"
                aria-label="Search stock footage"
                className="w-full h-8 rounded-md bg-ink-800 border border-ink-600 pl-7 pr-2 text-[13px] outline-none focus:border-accent-400"
              />
            </label>
            <button
              disabled={busy || q.trim().length < 2}
              className="h-8 px-3 rounded-md bg-ink-750 hover:bg-ink-700 text-[12.5px] disabled:opacity-40 inline-flex items-center gap-1"
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : 'Search'}
            </button>
          </form>
          {clips &&
            (clips.length ? (
              <div className="grid grid-cols-2 gap-2.5 mt-2.5">
                {clips.map(c => (
                  <button
                    key={c.id}
                    onClick={() => add(c)}
                    disabled={seq !== 'main' || !!adding}
                    title={`${c.name}, by ${c.by}`}
                    className="group text-left rounded-lg bg-ink-850 border border-ink-700 p-1.5 disabled:opacity-50"
                  >
                    <div className="relative overflow-hidden rounded-md">
                      <img
                        src={c.thumb}
                        alt=""
                        loading="lazy"
                        className="w-full aspect-video object-cover transition group-hover:scale-105"
                      />
                      <span className="absolute inset-0 grid place-items-center bg-black/45 opacity-0 group-hover:opacity-100 transition text-[12px] font-semibold">
                        {adding === c.id ? <Loader2 size={16} className="animate-spin" /> : 'Add at playhead'}
                      </span>
                      <span className="absolute right-1 bottom-1 rounded bg-black/60 px-1 text-[10.5px]">
                        {secs(c.dur)}
                      </span>
                    </div>
                    <div className="px-1 pt-1 text-[11px] text-fog-400 truncate">by {c.by}</div>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-fog-500 mt-2">No clips for that. Try a simpler word.</p>
            ))}
          <p className="text-[11px] text-fog-500 mt-2">
            Videos provided by{' '}
            <a
              href="https://www.pexels.com"
              target="_blank"
              rel="noreferrer"
              className="underline hover:text-fog-300"
            >
              Pexels
            </a>
            .
          </p>
        </>
      )}
    </section>
  )
}

/* ---------------- Media ---------------- */
export function MediaPanel() {
  const { title, seq, tl, commit, opN } = useEditor()
  const thumbs = useMemo(
    () =>
      ({
        raw: isSample() ? poster(DEMO_MAIN) : '',
        ...Object.fromEntries(BROLL.map(b => [b.id, poster(BROLL_CLIP[b.id] ?? 'mic')])),
      }) as Record<string, string>,
    [],
  )
  const insert = (id: string) => {
    const a = BROLL.find(x => x.id === id)!
    const anchor = tlToSrc(tl.v1, usePlayback.getState().t)
    commit([
      {
        type: 'addBroll',
        author: 'user',
        label: `Added B-roll “${a.name}”`,
        p: { id: 'b' + (opN + 1), asset: a.id, anchor, dur: a.dur },
      },
    ])
  }
  const ar = useEditor(s => (s.media.proxy ? s.media.ar : 16 / 9))
  const shape = ar
    ? Math.abs(ar - 16 / 9) < 0.03
      ? 'landscape 16:9'
      : Math.abs(ar - 9 / 16) < 0.03
        ? 'vertical 9:16'
        : Math.abs(ar - 1) < 0.03
          ? 'square'
          : ar > 1
            ? 'landscape'
            : 'portrait'
    : ''
  const stats = [
    [STATS.speakers, 'Speakers'],
    [STATS.shots, 'Shots'],
    [STATS.retakes, 'Repeated takes'],
    [STATS.fillers, 'Filler words'],
    [STATS.pauses, 'Pauses over 1.5 s'],
    [STATS.words, 'Timed words'],
  ]
  return (
    <div className="p-4 grid gap-6 pb-10">
      <section>
        <h3 className="text-[13px] font-semibold mb-2">Recording</h3>
        <div className="flex gap-3 items-center">
          {thumbs.raw ? (
            <img
              src={thumbs.raw}
              alt=""
              className="w-24 aspect-video rounded-md object-cover ring-1 ring-ink-600"
            />
          ) : (
            <span className="w-24 aspect-video rounded-md bg-ink-800 ring-1 ring-ink-600" />
          )}
          <div className="min-w-0">
            <div className="text-[13.5px] font-semibold truncate">{title}</div>
            <div className="text-[12px] text-fog-400">
              {fmtShort(SRC_DUR)}
              {shape ? `, ${shape}` : ''}
            </div>
            <div className="mt-1">
              <Pill tone="ok">Indexed</Pill>
            </div>
          </div>
        </div>
        <MontageLink />
      </section>
      <OnScreen />
      <MultiCam />
      <StyleMatch />
      <section>
        <h3 className="text-[13px] font-semibold mb-2">What indexing found</h3>
        <div className="grid grid-cols-3 gap-2">
          {stats.map(([n, l], i) => (
            <motion.div
              key={l}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
              className="rounded-lg bg-ink-800 p-2.5"
            >
              <div className="text-[20px] font-semibold leading-none">{n}</div>
              <div className="text-[11.5px] text-fog-400 mt-1">{l}</div>
            </motion.div>
          ))}
        </div>
      </section>
      <section>
        <h3 className="text-[13px] font-semibold mb-2">B-roll library</h3>
        <div className="grid grid-cols-2 gap-2.5">
          {BROLL.map(b => (
            <motion.button
              key={b.id}
              whileHover={{ y: -3 }}
              whileTap={{ scale: 0.97 }}
              disabled={seq !== 'main'}
              onClick={() => insert(b.id)}
              className="group text-left rounded-lg bg-ink-850 border border-ink-700 p-1.5 disabled:opacity-40"
            >
              <div className="relative overflow-hidden rounded-lg">
                <img
                  src={thumbs[b.id]}
                  alt=""
                  className="w-full aspect-video object-cover transition group-hover:scale-105"
                />
                <span className="absolute inset-0 grid place-items-center bg-black/40 opacity-0 group-hover:opacity-100 transition text-[12px] font-semibold">
                  Add at playhead
                </span>
              </div>
              <div className="px-1 pt-1.5 text-[12px] font-semibold truncate">{b.name}</div>
              <div className="px-1 text-[11px] text-fog-400">{secs(b.dur)}</div>
            </motion.button>
          ))}
        </div>
        <p className="text-[12px] text-fog-500 mt-2">
          B-roll stays attached to its moment when you cut around it.
        </p>
      </section>
      <StockSearch />
    </div>
  )
}

/** A video made from clips and photos: a way back to its pieces, to swap one without remaking it. */
function MontageLink() {
  const projectId = useEditor(s => s.projectId)
  const [is, setIs] = useState(false)
  useEffect(() => {
    setIs(false)
    if (projectId)
      void req('GET', `/projects/${projectId}/montage`)
        .then(d => setIs(!!d.montage?.plan))
        .catch(() => {})
  }, [projectId])
  if (!is) return null
  return (
    <a
      href={`#/montage/${projectId}`}
      className="mt-2.5 inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-ink-600 hover:bg-ink-800 text-[12.5px]"
    >
      Swap a clip or photo in this video
    </a>
  )
}
