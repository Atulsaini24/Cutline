import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  Clock,
  Film,
  Images,
  LayoutGrid,
  List,
  Play,
  RotateCcw,
  Search,
  Trash2,
  UploadCloud,
} from 'lucide-react'
import { toast } from 'sonner'
import { useSession } from '../lib/session'
import { mediaUrl, req, setPendingFile } from '../lib/api'
import clsx from 'clsx'
import { Button, Pill, Segmented } from '../components/ui'
import { AppShell } from '../components/site'
import { poster } from '../components/editor/Preview'
import { SENTS, SRC_DUR } from '../lib/sample'
import { fmtShort } from '../lib/format'
import { useEditor } from '../store/editor'

interface Proj {
  key: string
  title: string
  meta: string
  thumb: string
  status: 'ready' | 'indexing' | 'exported' | 'failed'
  progress?: number
  when: string
  remote?: boolean
  error?: string | null
  montage?: boolean
}
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000)
  return m < 1
    ? 'Just now'
    : m < 60
      ? `${m} min ago`
      : m < 1440
        ? `${Math.round(m / 60)} h ago`
        : `${Math.round(m / 1440)} d ago`
}

export default function Projects() {
  const nav = useNavigate()
  const { title, log, reset } = useEditor()
  const [over, setOver] = useState(false)
  const [q, setQ] = useState('')
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [filter, setFilter] = useState<'all' | 'ready' | 'indexing' | 'exported'>('all')
  const fileRef = useRef<HTMLInputElement>(null)
  const thumbs = useMemo(() => ['studio-hd', 'host', 'mic', 'duo', 'console'].map(poster), [])
  const mode = useSession(s => s.mode)
  const [remote, setRemote] = useState<Proj[] | null>(null)
  const load = () =>
    req('GET', '/projects')
      .then(r =>
        setRemote(
          r.projects.map((p: any): Proj => ({
            key: p.id,
            title: p.title,
            remote: true,
            error: p.error,
            montage: !!p.montage,
            status: p.status === 'ready' ? 'ready' : p.status === 'failed' ? 'failed' : 'indexing',
            progress: Math.round(((p.job?.progress ?? 0) * 0.8 + (p.status === 'uploading' ? 0 : 0.2)) * 100),
            thumb: p.poster ? mediaUrl(p.poster) : thumbs[p.synthetic ? 0 : 4],
            meta: `${p.shared ? `Shared by ${p.shared.owner}, ` : ''}${fmtShort(p.duration)} recording, ${p.edits} edit${p.edits === 1 ? '' : 's'}${p.stats ? `, ${p.stats.lines} lines` : ''}`,
            when: ago(p.updatedAt),
          })),
        ),
      )
      .catch(e => toast.error('Couldn’t load projects', { description: e.message }))
  useEffect(() => {
    if (mode === 'online') load()
  }, [mode])
  useEffect(() => {
    if (!remote?.some(p => p.status === 'indexing')) return
    const t = setInterval(load, 2500)
    return () => clearInterval(t)
  }, [remote])
  const del = async (p: Proj) => {
    if (!confirm(`Delete “${p.title}” and all its files?`)) return
    await req('DELETE', `/projects/${p.key}`)
    toast(`Deleted “${p.title}”`)
    load()
  }
  const demo: Proj[] = [
    {
      key: 'main',
      title,
      meta: `${fmtShort(SRC_DUR)} recording, ${log.length} edit${log.length === 1 ? '' : 's'}`,
      thumb: thumbs[0],
      status: 'ready',
      when: 'Edited just now',
    },
    {
      key: 'priya',
      title: 'Interview with Priya, raw',
      meta: '1:48:20 recording',
      thumb: thumbs[1],
      status: 'indexing',
      progress: 64,
      when: 'Uploaded today',
    },
    {
      key: 'trailer',
      title: 'Channel trailer v2',
      meta: '0:58 final cut',
      thumb: thumbs[2],
      status: 'exported',
      when: '3 days ago',
    },
    {
      key: 'ep13',
      title: 'Episode 13, treating a small room',
      meta: '41:12 recording, 3 Shorts',
      thumb: thumbs[3],
      status: 'exported',
      when: 'Last week',
    },
    {
      key: 'qa',
      title: 'Live Q&A, March',
      meta: '1:02:40 recording, 22 edits',
      thumb: thumbs[4],
      status: 'ready',
      when: '2 weeks ago',
    },
  ]
  const all = mode === 'online' && remote ? remote : demo
  const list = all.filter(
    p => (filter === 'all' || p.status === filter) && p.title.toLowerCase().includes(q.toLowerCase()),
  )
  const startUpload = (name: string, size = 0, file?: File) => {
    setPendingFile(file ?? null)
    nav('/upload', { state: { name, size } })
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    const f = e.dataTransfer.files[0]
    if (f) startUpload(f.name, f.size, f)
  }
  const open = (p: Proj) => {
    if (p.remote) {
      if (p.montage && p.status !== 'ready') {
        nav(`/montage/${p.key}`)
        return
      }
      if (p.status === 'ready') nav(`/editor/${p.key}`)
      else if (p.status === 'indexing') nav('/upload', { state: { projectId: p.key } })
      else nav('/upload', { state: { projectId: p.key } })
      return
    }
    p.status === 'indexing' ? startUpload('Interview with Priya, raw.mov') : nav('/editor')
  }

  const Status = ({ p }: { p: Proj }) =>
    p.status === 'ready' ? (
      <Pill tone="ok">Ready</Pill>
    ) : p.status === 'indexing' ? (
      <Pill tone="agent">Indexing {p.progress}%</Pill>
    ) : p.status === 'exported' ? (
      <Pill>Exported</Pill>
    ) : (
      <span className="inline-flex items-center gap-1 rounded-md px-1.5 py-px text-[11px] font-medium bg-coral-500/15 text-coral-400">
        <AlertTriangle size={11} />
        Failed
      </span>
    )

  return (
    <AppShell
      title="Projects"
      actions={
        <>
          {mode !== 'online' && (
            <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} onClick={() => reset()}>
              Reset demo
            </Button>
          )}
          <Button
            size="sm"
            variant="agent"
            icon={<UploadCloud size={14} />}
            onClick={() => fileRef.current?.click()}
          >
            New project
          </Button>
        </>
      }
    >
      <label
        onDragOver={e => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={clsx(
          'flex flex-col sm:flex-row sm:items-center gap-4 rounded-xl border border-dashed p-5 cursor-pointer transition-colors',
          over ? 'border-accent-400 bg-accent-400/5' : 'border-ink-600 bg-ink-900 hover:border-ink-500',
        )}
      >
        <span className="w-11 h-11 rounded-lg grid place-items-center bg-ink-800 text-accent-300 shrink-0">
          <UploadCloud size={20} />
        </span>
        <div className="min-w-0">
          <div className="text-[15px] font-medium">
            {over ? 'Drop to start uploading' : 'Drop a video here to start a new project'}
          </div>
          <div className="text-fog-400 text-[13.5px] mt-0.5">
            Long recordings are fine. Uploads resume if your connection drops.
          </div>
        </div>
        <div className="sm:ml-auto flex gap-2 flex-wrap">
          <Button
            size="sm"
            variant="secondary"
            icon={<Film size={14} />}
            onClick={e => {
              e.preventDefault()
              startUpload('Episode 15, raw recording.mp4')
            }}
          >
            Use a sample
          </Button>
          {mode === 'online' && (
            <Button
              size="sm"
              variant="secondary"
              icon={<Images size={14} />}
              onClick={e => {
                e.preventDefault()
                nav('/montage')
              }}
            >
              Clips and photos into a video
            </Button>
          )}
          <Button
            size="sm"
            variant="primary"
            onClick={e => {
              e.preventDefault()
              fileRef.current?.click()
            }}
          >
            Choose file
          </Button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="video/*"
          hidden
          onChange={e => {
            const f = e.target.files?.[0]
            if (f) startUpload(f.name, f.size, f)
            e.target.value = ''
          }}
        />
      </label>

      <div className="mt-8 flex flex-wrap items-center gap-3">
        <Segmented
          label="Filter projects"
          value={filter}
          onChange={setFilter}
          options={(['all', 'ready', 'indexing', 'exported'] as const).map(f => ({
            id: f,
            label: f[0].toUpperCase() + f.slice(1),
          }))}
        />
        <label className="flex items-center gap-2 h-9 rounded-lg bg-ink-850 border border-ink-700 px-3 focus-within:border-accent-400 flex-1 min-w-[180px] max-w-[300px]">
          <Search size={15} className="text-fog-500" />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Search projects"
            className="bg-transparent outline-none text-[14px] flex-1 min-w-0 placeholder:text-fog-500"
          />
        </label>
        <div className="ml-auto">
          <Segmented
            label="View"
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { id: 'grid', label: <LayoutGrid size={15} aria-label="Grid view" /> },
              { id: 'list', label: <List size={15} aria-label="List view" /> },
            ]}
          />
        </div>
      </div>

      {view === 'grid' ? (
        <div className="mt-6 grid sm:grid-cols-2 xl:grid-cols-3 gap-5">
          {list.map(p => (
            <div
              key={p.key}
              className="group relative rounded-xl border border-ink-700 bg-ink-900 hover:border-ink-500 transition-colors"
            >
              <button onClick={() => open(p)} className="w-full text-left">
                <div className="relative aspect-video rounded-t-xl overflow-hidden bg-black">
                  <img
                    src={p.thumb}
                    alt=""
                    className={clsx(
                      'w-full h-full object-cover',
                      p.status === 'indexing' && 'opacity-50 saturate-50',
                    )}
                  />
                  <span className="absolute inset-0 grid place-items-center bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity">
                    <span className="w-11 h-11 rounded-full bg-white/95 text-ink-950 grid place-items-center">
                      <Play size={17} fill="currentColor" />
                    </span>
                  </span>
                  {p.status === 'indexing' && (
                    <div className="absolute inset-x-3 bottom-3 h-1 rounded bg-black/50 overflow-hidden">
                      <div
                        className="h-full bg-accent-400 transition-[width] duration-700"
                        style={{ width: `${p.progress}%` }}
                      />
                    </div>
                  )}
                </div>
                <div className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="text-[15px] font-medium leading-snug">{p.title}</div>
                    <Status p={p} />
                  </div>
                  <div className="mt-1.5 text-[13px] text-fog-400 flex items-center gap-1.5">
                    <Clock size={12} className="shrink-0" />
                    <span className="truncate">
                      {p.when} · {p.meta}
                    </span>
                  </div>
                </div>
              </button>
              {p.remote && (
                <button
                  aria-label={`Delete ${p.title}`}
                  onClick={() => del(p)}
                  className="absolute top-2.5 right-2.5 w-8 h-8 rounded-md bg-black/60 grid place-items-center text-fog-200 hover:text-coral-400 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-6 rounded-xl border border-ink-700 divide-y divide-ink-700 overflow-hidden">
          {list.map(p => (
            <button
              key={p.key}
              onClick={() => open(p)}
              className="w-full grid grid-cols-[88px_1fr_auto] gap-4 items-center p-3 bg-ink-900 hover:bg-ink-850 text-left transition-colors"
            >
              <img src={p.thumb} alt="" className="w-[88px] aspect-video rounded-md object-cover" />
              <div className="min-w-0">
                <div className="text-[14px] font-medium truncate">{p.title}</div>
                <div className="text-[13px] text-fog-400 truncate">
                  {p.when} · {p.meta}
                </div>
              </div>
              <Status p={p} />
            </button>
          ))}
        </div>
      )}
      {!list.length && (
        <div className="mt-10 text-center text-[14px] text-fog-400">
          {q ? `No projects match “${q}”.` : 'No projects yet. Drop a video above to start one.'}
        </div>
      )}
    </AppShell>
  )
}
