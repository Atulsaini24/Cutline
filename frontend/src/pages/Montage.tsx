/* Make a video from many clips and photos: add the files, say what you want, and the AI plans the order,
   trims, photo moves, transitions, look, music and title. The result opens in the editor as ordinary,
   editable clips, so every choice can be changed or undone. */
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Film,
  Image as ImageIcon,
  Loader2,
  Sparkles,
  Trash2,
  UploadCloud,
  Wand2,
} from 'lucide-react'
import { toast } from 'sonner'
import clsx from 'clsx'
import { Button, Logo, Segmented, pageMotion } from '../components/ui'
import { getToken, mediaUrl, onEvent, req, subscribe } from '../lib/api'
import { useSession } from '../lib/session'

type FileRec = { id: string; name: string; kind: 'video' | 'photo'; size: number }
type Pending = {
  key: string
  name: string
  kind: 'video' | 'photo'
  pct: number
  preview: string
  error?: string
}
type Job = { type?: string; status: string; progress: number; step: string | null; error: string | null }
const BASE: string = (import.meta as any).env?.VITE_API_URL ?? '/api'
const PHOTO = /\.(jpe?g|png|webp|bmp)$/i
const EXAMPLES = [
  'A 30 second travel reel, upbeat, vertical',
  'A calm memories video with soft dissolves and warm colour',
  'Birthday video titled "Happy 30th, Sam", energetic',
  'Product showcase, punchy cuts, square, no music',
]

/** Upload one file as the request body, with progress (fetch has no upload progress). */
function send(pid: string, f: File, onPct: (p: number) => void) {
  return new Promise<FileRec>((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open('POST', `${BASE}/projects/${pid}/montage/files?name=${encodeURIComponent(f.name)}`)
    const t = getToken()
    if (t) x.setRequestHeader('Authorization', `Bearer ${t}`)
    x.setRequestHeader('Content-Type', 'application/octet-stream')
    x.upload.onprogress = e => e.lengthComputable && onPct(e.loaded / e.total)
    x.onload = () => {
      let d: any = null
      try {
        d = JSON.parse(x.responseText)
      } catch {
        /* ignore */
      }
      x.status < 300 ? resolve(d.file) : reject(new Error(d?.error ?? `Upload failed (${x.status}).`))
    }
    x.onerror = () => reject(new Error('Can’t reach the Cutline server.'))
    x.send(f)
  })
}

export default function Montage() {
  const { id } = useParams()
  const nav = useNavigate()
  const mode = useSession(s => s.mode)
  const [pid, setPid] = useState<string | null>(id ?? null)
  const [title, setTitle] = useState('My video')
  const [files, setFiles] = useState<FileRec[]>([])
  const [pending, setPending] = useState<Pending[]>([])
  const [prompt, setPrompt] = useState('')
  const [aspect, setAspect] = useState<'auto' | '16:9' | '9:16' | '1:1'>('auto')
  const [job, setJob] = useState<Job | null>(null)
  const [plan, setPlan] = useState<any>(null)
  const [planner, setPlanner] = useState<string | null>(null)
  const [ai, setAi] = useState<{ ai: boolean; vision: boolean } | null>(null)
  const [over, setOver] = useState(false)
  const [ready, setReady] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const creating = useRef<Promise<string> | null>(null)
  // open the editor when a video made on this visit is ready (not when coming back to swap a piece)
  const goAfter = useRef(false)

  useEffect(() => {
    if (!pid) return
    subscribe(pid)
    req('GET', `/projects/${pid}`)
      .then(d => {
        setTitle(d.project.title)
        if (d.project.status === 'ready' && d.index) setReady(true)
      })
      .catch(() => {})
    req('GET', `/projects/${pid}/montage`)
      .then(d => {
        setAi({ ai: d.ai, vision: d.vision })
        if (d.montage) {
          setFiles(d.montage.files)
          setPrompt(d.montage.prompt ?? '')
          if (d.montage.aspect) setAspect(d.montage.aspect)
          setPlan(d.montage.plan)
          setPlanner(d.montage.planner)
        }
        if (d.job && d.job.status !== 'done') setJob({ ...d.job, type: 'montage' })
      })
      .catch(e => toast.error(e.message))
    return onEvent(m => {
      if (m.projectId !== pid) return
      if (
        m.type === 'job' &&
        (m.job?.type === 'montage' || m.job?.type === 'montage-swap' || m.job?.type === 'ingest')
      ) {
        setJob({ ...m.job, type: m.job.type })
        if (m.job.type === 'ingest' && m.job.status === 'done') setReady(true)
      }
      if (m.type === 'montage') {
        setPlan(m.plan)
        setPlanner(m.planner)
        if (m.note) toast(m.note)
      }
      if (m.type === 'project' && m.fields?.status === 'failed')
        setJob(j => ({
          ...(j ?? { progress: 0, step: null }),
          status: 'failed',
          error: m.fields.error ?? 'Failed.',
        }))
    })
  }, [pid])
  useEffect(() => {
    if (goAfter.current && ready && job?.type === 'ingest' && job.status === 'done') {
      const t = setTimeout(() => nav(`/editor/${pid}`), 1200)
      return () => clearTimeout(t)
    }
  }, [ready, job])

  if (mode === 'checking')
    return <div className="h-screen grid place-items-center text-fog-400">Connecting…</div>
  if (mode !== 'online')
    return (
      <div className="min-h-screen grid place-items-center p-6 text-center">
        <div>
          <Logo size={26} />
          <p className="mt-5 text-fog-300 max-w-md">
            Making a video from clips and photos runs on the server. Sign in to try it.
          </p>
          <Button className="mt-4" variant="agent" onClick={() => nav('/signin')}>
            Sign in
          </Button>
        </div>
      </div>
    )

  const project = () => {
    if (pid) return Promise.resolve(pid)
    creating.current ??= req('POST', '/projects', { title: title.trim() || 'My video' }).then(r => {
      setPid(r.project.id)
      nav(`/montage/${r.project.id}`, { replace: true })
      return r.project.id as string
    })
    return creating.current
  }
  const add = async (list: FileList | File[]) => {
    const arr = [...list].filter(
      f =>
        /^(video|image)\//.test(f.type) ||
        PHOTO.test(f.name) ||
        /\.(mp4|mov|m4v|mkv|webm|avi)$/i.test(f.name),
    )
    if (!arr.length) {
      toast.error('Add video clips or photos.')
      return
    }
    let id: string
    try {
      id = await project()
    } catch (e) {
      toast.error((e as Error).message)
      return
    }
    // two at a time, in the order chosen
    const items = arr.map(f => ({
      f,
      p: {
        key: Math.random().toString(36).slice(2),
        name: f.name,
        kind: (f.type.startsWith('image') || PHOTO.test(f.name) ? 'photo' : 'video') as Pending['kind'],
        pct: 0,
        preview: URL.createObjectURL(f),
      },
    }))
    setPending(ps => [...ps, ...items.map(x => x.p)])
    let next = 0
    await Promise.all(
      [0, 1].map(async () => {
        while (next < items.length) {
          const { f, p } = items[next++]
          try {
            const rec = await send(id, f, pct =>
              setPending(ps => ps.map(x => (x.key === p.key ? { ...x, pct } : x))),
            )
            setFiles(fs => [...fs, rec])
            setPending(ps => ps.filter(x => x.key !== p.key))
            URL.revokeObjectURL(p.preview)
          } catch (e) {
            setPending(ps => ps.map(x => (x.key === p.key ? { ...x, error: (e as Error).message } : x)))
          }
        }
      }),
    )
  }
  const remove = async (f: FileRec) => {
    try {
      const r = await req('DELETE', `/projects/${pid}/montage/files/${f.id}`)
      setFiles(r.files)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const move = async (k: number, d: -1 | 1) => {
    const next = [...files]
    const [x] = next.splice(k, 1)
    next.splice(k + d, 0, x)
    setFiles(next)
    await req('PATCH', `/projects/${pid}/montage/order`, { ids: next.map(f => f.id) }).catch(() => {})
  }
  const make = async () => {
    if (!pid || !files.length) return
    if (pending.some(p => !p.error)) {
      toast('Wait for the uploads to finish.')
      return
    }
    try {
      if (title.trim()) await req('PATCH', `/projects/${pid}`, { title: title.trim() }).catch(() => {})
      await req('POST', `/projects/${pid}/montage`, { prompt, aspect: aspect === 'auto' ? null : aspect })
      goAfter.current = true
      setPlan(null)
      setReady(false)
      setJob({ type: 'montage', status: 'queued', progress: 0, step: 'queued', error: null })
    } catch (e) {
      toast.error('Couldn’t start', { description: (e as Error).message })
    }
  }
  const swap = async (k: number, file: string) => {
    try {
      await req('POST', `/projects/${pid}/montage/pieces/${k}`, { file })
      goAfter.current = false
      setReady(false)
      setJob({ type: 'montage-swap', status: 'queued', progress: 0, step: 'queued', error: null })
      toast(`Swapping piece ${k + 1}`, {
        description: 'Only that piece is rebuilt. Your edits stay where they are.',
      })
    } catch (e) {
      toast.error('Couldn’t swap it', { description: (e as Error).message })
    }
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    void add(e.dataTransfer.files)
  }
  const busy =
    !!job &&
    (job.status === 'queued' ||
      job.status === 'claimed' ||
      job.status === 'running' ||
      (job.type === 'montage' && job.status === 'done' && !ready))
  const overall = !job ? 0 : job.type !== 'ingest' ? job.progress * 0.75 : 0.75 + job.progress * 0.25
  const fileById = new Map(files.map(f => [f.id, f]))

  return (
    <motion.div {...pageMotion} className="min-h-full">
      <header className="flex items-center gap-4 px-6 md:px-10 py-5 border-b border-ink-700">
        <Button variant="ghost" size="sm" icon={<ArrowLeft size={15} />} onClick={() => nav('/projects')}>
          Projects
        </Button>
        <Logo size={22} />
      </header>
      <main className="px-6 md:px-10 py-8 max-w-[1240px] mx-auto grid lg:grid-cols-[1.15fr_1fr] gap-8 items-start">
        <section className="min-w-0">
          <p className="text-[12px] uppercase tracking-[.14em] text-accent-300 font-medium">
            Clips and photos into one video
          </p>
          <input
            value={title}
            onChange={e => setTitle(e.target.value)}
            aria-label="Video title"
            className="mt-2 w-full bg-transparent font-serif text-[34px] md:text-[42px] leading-[1.05] outline-none border-b border-transparent focus:border-ink-600"
          />
          <label
            onDragOver={e => {
              e.preventDefault()
              setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
            className={clsx(
              'mt-6 flex flex-col sm:flex-row sm:items-center gap-4 rounded-xl border border-dashed p-5 cursor-pointer transition-colors',
              over ? 'border-accent-400 bg-accent-400/5' : 'border-ink-600 bg-ink-900 hover:border-ink-500',
            )}
          >
            <span className="w-11 h-11 rounded-lg grid place-items-center bg-ink-800 text-accent-300 shrink-0">
              <UploadCloud size={20} />
            </span>
            <div className="min-w-0">
              <div className="text-[15px] font-medium">
                {over ? 'Drop to add them' : 'Drop clips and photos here'}
              </div>
              <div className="text-fog-400 text-[13.5px] mt-0.5">
                Up to 60 files. Videos up to 4 GB each, photos up to 40 MB. Drag the order here, or let the AI
                decide.
              </div>
            </div>
            <Button
              size="sm"
              variant="primary"
              className="sm:ml-auto"
              onClick={e => {
                e.preventDefault()
                input.current?.click()
              }}
            >
              Choose files
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              accept="video/*,image/jpeg,image/png,image/webp,image/bmp"
              hidden
              onChange={e => {
                if (e.target.files) void add(e.target.files)
                e.target.value = ''
              }}
            />
          </label>

          <ul className="mt-5 grid gap-2">
            <AnimatePresence initial={false}>
              {files.map((f, k) => (
                <motion.li
                  key={f.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="flex items-center gap-3 rounded-lg border border-ink-700 bg-ink-900 p-2 pr-3"
                >
                  <span className="w-6 text-center text-[12px] font-mono text-fog-500">{k + 1}</span>
                  <img
                    src={mediaUrl(`/projects/${pid}/montage/files/${f.id}/thumb`)}
                    alt=""
                    className="w-[72px] aspect-video rounded object-cover bg-ink-800"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] truncate">{f.name}</div>
                    <div className="text-[12px] text-fog-500 flex items-center gap-1">
                      {f.kind === 'photo' ? <ImageIcon size={11} /> : <Film size={11} />}
                      {f.kind === 'photo' ? 'Photo' : 'Clip'} ·{' '}
                      {f.size >= 1024 ** 2
                        ? `${(f.size / 1024 ** 2).toFixed(1)} MB`
                        : `${Math.max(1, Math.round(f.size / 1024))} KB`}
                    </div>
                  </div>
                  <button
                    disabled={busy || k === 0}
                    onClick={() => void move(k, -1)}
                    aria-label={`Move ${f.name} earlier`}
                    className="w-7 h-7 grid place-items-center rounded text-fog-400 hover:bg-ink-800 disabled:opacity-25"
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    disabled={busy || k === files.length - 1}
                    onClick={() => void move(k, 1)}
                    aria-label={`Move ${f.name} later`}
                    className="w-7 h-7 grid place-items-center rounded text-fog-400 hover:bg-ink-800 disabled:opacity-25"
                  >
                    <ArrowDown size={14} />
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => void remove(f)}
                    aria-label={`Remove ${f.name}`}
                    className="w-7 h-7 grid place-items-center rounded text-fog-400 hover:text-coral-400 hover:bg-ink-800 disabled:opacity-25"
                  >
                    <Trash2 size={14} />
                  </button>
                </motion.li>
              ))}
              {pending.map(p => (
                <motion.li
                  key={p.key}
                  layout
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="flex items-center gap-3 rounded-lg border border-ink-700 bg-ink-900/60 p-2 pr-3"
                >
                  <span className="w-6" />
                  {p.kind === 'photo' ? (
                    <img
                      src={p.preview}
                      alt=""
                      className="w-[72px] aspect-video rounded object-cover opacity-60"
                    />
                  ) : (
                    <video
                      src={p.preview}
                      muted
                      className="w-[72px] aspect-video rounded object-cover opacity-60"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] truncate">{p.name}</div>
                    {p.error ? (
                      <div className="text-[12px] text-coral-400">{p.error}</div>
                    ) : (
                      <div className="mt-1.5 h-1 rounded bg-ink-700 overflow-hidden">
                        <div
                          className="h-full bg-accent-400 transition-[width]"
                          style={{ width: `${Math.round(p.pct * 100)}%` }}
                        />
                      </div>
                    )}
                  </div>
                  {p.error && (
                    <button
                      onClick={() => setPending(ps => ps.filter(x => x.key !== p.key))}
                      aria-label="Dismiss"
                      className="text-fog-500 hover:text-fog-100 text-[12px]"
                    >
                      Dismiss
                    </button>
                  )}
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
          {!files.length && !pending.length && (
            <p className="mt-4 text-[13.5px] text-fog-500">
              No files yet. Add the clips and photos you want in the video.
            </p>
          )}
        </section>

        <section className="lg:sticky lg:top-6 grid gap-4">
          <div className="rounded-xl border border-ink-700 bg-ink-900 p-5">
            <h2 className="font-semibold flex items-center gap-2">
              <Sparkles size={15} className="text-accent-300" />
              What do you want?
            </h2>
            <textarea
              value={prompt}
              onChange={e => setPrompt(e.target.value)}
              rows={4}
              maxLength={1000}
              disabled={busy}
              placeholder="e.g. A 45 second recap of our trip to Goa: upbeat, vertical for Reels, start with the beach, end on the sunset photo, titled “Goa 2026”"
              className="mt-3 w-full rounded-lg bg-ink-850 border border-ink-700 focus:border-accent-400 outline-none p-3 text-[14px] resize-y"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {EXAMPLES.map(x => (
                <button
                  key={x}
                  disabled={busy}
                  onClick={() => setPrompt(x)}
                  className="text-[12px] px-2 py-1 rounded-full bg-ink-800 hover:bg-ink-750 text-fog-300 disabled:opacity-40"
                >
                  {x}
                </button>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <span className="text-[13px] text-fog-400">Format</span>
              <Segmented
                label="Format"
                size="sm"
                value={aspect}
                onChange={setAspect}
                options={[
                  { id: 'auto', label: 'Auto' },
                  { id: '16:9', label: '16:9' },
                  { id: '9:16', label: '9:16' },
                  { id: '1:1', label: '1:1' },
                ]}
              />
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button
                variant="agent"
                icon={busy ? <Loader2 size={15} className="animate-spin" /> : <Wand2 size={15} />}
                disabled={busy || !files.length || pending.some(p => !p.error)}
                onClick={() => void make()}
              >
                {plan && !busy ? 'Make it again' : 'Make the video'}
              </Button>
              {ready && !busy && (
                <Button variant="secondary" onClick={() => nav(`/editor/${pid}`)}>
                  Open in editor
                </Button>
              )}
            </div>
            <p className="mt-3 text-[12px] text-fog-500 leading-snug">
              {ai?.ai === false
                ? 'No AI is set up, so built-in rules plan the video from your words (length, mood, format, title). Add a free key in Settings for an AI plan.'
                : `The AI plans the order, trims, photo moves, transitions, colour and music${ai?.vision ? ', after looking at what is in each file' : ''}. Everything opens in the editor as normal clips you can change.`}
              {plan && ' Making it again replaces the current edit.'}
            </p>
          </div>

          {(job || plan) && (
            <div className="rounded-xl border border-ink-700 bg-ink-900 p-5">
              {job && (
                <>
                  <div className="flex items-end justify-between gap-4">
                    <div>
                      <div className="text-[13px] text-fog-400">
                        {job.status === 'failed'
                          ? 'Failed'
                          : ready
                            ? 'Ready'
                            : job.type === 'ingest'
                              ? 'Indexing the video'
                              : job.type === 'montage-swap'
                                ? 'Swapping a piece'
                                : 'Making the video'}
                      </div>
                      <div className="mt-1 text-[30px] font-semibold leading-none">
                        {Math.round((ready ? 1 : overall) * 100)}%
                      </div>
                    </div>
                    <div className="text-[13px] text-fog-300 text-right max-w-[60%]">
                      {ready ? (
                        <span className="inline-flex items-center gap-1 text-jade-400">
                          <Check size={14} />
                          {goAfter.current ? 'Opening the editor' : 'Done'}
                        </span>
                      ) : (
                        (job.step ?? 'Queued')
                      )}
                    </div>
                  </div>
                  <div className="mt-3 h-1.5 rounded-full bg-ink-700 overflow-hidden">
                    <div
                      className="h-full bg-accent-400 transition-[width] duration-500"
                      style={{ width: `${Math.round((ready ? 1 : overall) * 100)}%` }}
                    />
                  </div>
                  {job.status === 'failed' && <p className="mt-3 text-[13px] text-coral-400">{job.error}</p>}
                </>
              )}
              {plan && (
                <div className={job ? 'mt-5' : ''}>
                  <div className="text-[13px] font-semibold text-fog-200">
                    The plan{planner && <span className="font-normal text-fog-500"> · by {planner}</span>}
                  </div>
                  {plan.summary && (
                    <p className="mt-1 text-[13.5px] text-fog-300 leading-snug">{plan.summary}</p>
                  )}
                  <ol className="mt-3 grid gap-1 max-h-[260px] overflow-auto pr-1">
                    {plan.pieces.map((p: any, k: number) => {
                      const f = fileById.get(p.file)
                      return (
                        <li key={k} className="flex items-center gap-2 text-[12.5px]">
                          <span className="w-5 text-right font-mono text-fog-500">{k + 1}</span>
                          {f ? (
                            <img
                              src={mediaUrl(`/projects/${pid}/montage/files/${f.id}/thumb`)}
                              alt=""
                              className="w-10 aspect-video rounded object-cover"
                            />
                          ) : (
                            <span className="w-10" />
                          )}
                          {ready && !busy && files.length > 1 ? (
                            <select
                              value={p.file}
                              onChange={e => void swap(k, e.target.value)}
                              aria-label={`Swap piece ${k + 1}`}
                              title="Swap this piece for another file; it keeps its length and your edits stay"
                              className="flex-1 min-w-0 h-7 rounded-md bg-ink-900 border border-ink-700 text-[12px] text-fog-200 px-1.5 truncate"
                            >
                              {files.map(x => (
                                <option key={x.id} value={x.id}>
                                  {x.name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="truncate flex-1 text-fog-300">{f?.name ?? p.file}</span>
                          )}
                          <span className="font-mono text-fog-500">
                            {f?.kind === 'photo'
                              ? `${((p.e - p.s) / 1000).toFixed(1)} s, ${p.motion === 'none' ? 'still' : p.motion === 'in' ? 'zoom in' : p.motion === 'out' ? 'zoom out' : 'pan'}`
                              : `${(p.s / 1000).toFixed(1)}–${(p.e / 1000).toFixed(1)} s${p.audio ? ', own sound' : ''}`}
                          </span>
                        </li>
                      )
                    })}
                  </ol>
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </motion.div>
  )
}
