/* Multi-cam: add other camera angles of the same recording. Each is lined up with the main recording by its sound
   on the server; then switch cameras by speaker automatically, or pick the camera at the playhead by hand.
   Switching is an ordinary edit, so it can be undone, and cuts, moves and speed changes leave it alone. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Loader2, Minus, Plus, Upload, Wand2, X } from 'lucide-react'
import { toast } from 'sonner'
import clsx from 'clsx'
import { useEditor, usePlayback } from '../../store/editor'
import { INDEX } from '../../lib/sample'
import { getToken, onEvent } from '../../lib/api'
import { tlToSrc } from '../../lib/timeline'
import { MAIN, autoCams, camAt, camBreaks } from '../../../../shared/multicam'

const BASE: string = (import.meta as any).env?.VITE_API_URL ?? '/api'
const CAM_COLORS = ['#9CA3AF', '#A78BFA', '#56CFE8', '#F7BE4A', '#F472B6']

export function MultiCam() {
  const { projectId, tl, commit } = useEditor(s => ({ projectId: s.projectId, tl: s.tl, commit: s.commit }))
  const [up, setUp] = useState<{ name: string; pct: number; step?: string } | null>(null)
  const [map, setMap] = useState<Record<string, string>>({})
  const input = useRef<HTMLInputElement>(null)
  const cams = tl.cams
  const angles = cams?.angles ?? []
  useEffect(() => {
    if (!projectId) return
    return onEvent(m => {
      if (m.projectId !== projectId) return
      if (m.type === 'job' && m.job?.type === 'angle')
        setUp(u => (u ? { ...u, pct: 1, step: m.job.step ?? 'processing' } : u))
      if (m.type === 'angle') {
        setUp(null)
        if (m.error) toast.error('Couldn’t add the angle', { description: m.error })
        else
          toast.success(`Added “${m.name}”`, {
            description: `${m.how}. It starts at ${(m.offset / 1000).toFixed(2)} s of your recording.`,
          })
      }
    })
  }, [projectId])
  const switches = cams?.cuts.length ?? 0
  const t = usePlayback(s => s.t)
  const here = useMemo(() => camAt(cams, tlToSrc(useEditor.getState().ranges(), t))?.id ?? MAIN, [cams, t])
  if (!projectId) return null

  const add = (f: File) => {
    setUp({ name: f.name, pct: 0 })
    const x = new XMLHttpRequest()
    x.open('POST', `${BASE}/projects/${projectId}/angles?name=${encodeURIComponent(f.name)}`)
    const tok = getToken()
    if (tok) x.setRequestHeader('Authorization', `Bearer ${tok}`)
    x.setRequestHeader('Content-Type', 'application/octet-stream')
    x.upload.onprogress = e =>
      e.lengthComputable && setUp(u => u && { ...u, pct: (e.loaded / e.total) * 0.95 })
    x.onload = () => {
      if (x.status >= 300) {
        let msg = `Upload failed (${x.status}).`
        try {
          msg = JSON.parse(x.responseText).error ?? msg
        } catch {
          /* ignore */
        }
        toast.error(msg)
        setUp(null)
      } else setUp(u => u && { ...u, pct: 1, step: 'queued' })
    }
    x.onerror = () => {
      toast.error('Can’t reach the Cutline server.')
      setUp(null)
    }
    x.send(f)
  }
  const nudge = (id: string, ms: number) => {
    const a = angles.find(x => x.id === id)!
    commit(
      [
        {
          type: 'updateAngle',
          author: 'user',
          label: `Nudged “${a.name}” ${ms > 0 ? 'later' : 'earlier'}`,
          p: { id, offset: a.offset + ms },
        },
      ],
      { silent: true },
    )
  }
  const auto = () => {
    const cuts = autoCams(INDEX, cams!, { map })
    if (!cuts.length) {
      toast('No switches to make', {
        description: 'The angles may not overlap the speech. Check they are lined up.',
      })
      return
    }
    const runId = 'cams' + Date.now().toString(36)
    commit(
      [
        {
          type: 'setCams',
          author: 'agent',
          runId,
          label: `Switched cameras by speaker (${cuts.length} switches)`,
          p: { cuts },
        },
      ],
      { silent: true },
    )
    toast.success(`${cuts.length} camera switches`, {
      description: 'Each speaker gets their camera; long stretches cut away to keep it moving.',
      action: { label: 'Undo', onClick: () => useEditor.getState().revertRun(runId) },
    })
  }
  const pick = (cam: string) => {
    const at = Math.round(tlToSrc(useEditor.getState().ranges(), usePlayback.getState().t))
    const name = cam === MAIN ? 'Main' : angles.find(a => a.id === cam)?.name
    commit([{ type: 'camCut', author: 'user', label: `Switched to ${name} camera`, p: { at, cam } }], {
      silent: true,
    })
  }
  const remove = (id: string) => {
    const a = angles.find(x => x.id === id)!
    commit([{ type: 'removeAngle', author: 'user', label: `Removed camera angle “${a.name}”`, p: { id } }])
  }
  const all = [{ id: MAIN, name: 'Main' }, ...angles]

  return (
    <section>
      <h3 className="text-[13px] font-semibold mb-1 flex items-center gap-1.5">
        <Camera size={14} className="text-fog-400" />
        Camera angles
      </h3>
      <p className="text-[12px] text-fog-400 leading-snug">
        Filmed with more than one camera? Add the other angles. Each is lined up with this recording by its
        sound; the sound you hear stays this recording’s.
      </p>
      <input
        ref={input}
        type="file"
        accept="video/*"
        hidden
        onChange={e => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) add(f)
        }}
      />
      {angles.length > 0 && (
        <ul className="mt-2.5 grid gap-1.5">
          {angles.map((a, k) => (
            <li key={a.id} className="rounded-lg border border-ink-700 px-2.5 py-2">
              <div className="flex items-center gap-2 text-[12.5px]">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ background: CAM_COLORS[k + 1] }}
                />
                <span className="truncate flex-1">{a.name}</span>
                <span
                  className={clsx('text-[11px]', a.conf >= 0.35 ? 'text-jade-400' : 'text-amber-400')}
                  title="How clearly the sound matched"
                >
                  {a.conf >= 0.35 ? 'In sync' : 'Check sync'}
                </span>
                <button
                  onClick={() => remove(a.id)}
                  aria-label={`Remove ${a.name}`}
                  className="text-fog-500 hover:text-coral-400"
                >
                  <X size={13} />
                </button>
              </div>
              <div className="mt-1.5 flex items-center gap-1 text-[11.5px] text-fog-400">
                <span className="flex-1">
                  Starts at <span className="font-mono text-fog-300">{(a.offset / 1000).toFixed(2)} s</span>
                </span>
                {[-100, -33, 33, 100].map(ms => (
                  <button
                    key={ms}
                    onClick={() => nudge(a.id, ms)}
                    title={`${ms > 0 ? 'Later' : 'Earlier'} by ${Math.abs(ms)} ms${Math.abs(ms) === 33 ? ' (one frame)' : ''}`}
                    className="h-6 px-1.5 rounded hover:bg-ink-800 font-mono inline-flex items-center gap-0.5"
                  >
                    {ms < 0 ? <Minus size={10} /> : <Plus size={10} />}
                    {Math.abs(ms)}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {up && (
        <div className="mt-2.5 text-[12px] text-fog-300">
          <div className="flex items-center gap-1.5">
            <Loader2 size={12} className="animate-spin text-accent-400" />
            <span className="truncate">{up.step ? `${up.name}: ${up.step}` : `Uploading ${up.name}`}</span>
          </div>
          {!up.step && (
            <div className="mt-1 h-1 rounded bg-ink-700 overflow-hidden">
              <div className="h-full bg-accent-400" style={{ width: `${Math.round(up.pct * 100)}%` }} />
            </div>
          )}
        </div>
      )}
      {angles.length > 0 && (
        <>
          <div className="mt-3 text-[11.5px] text-fog-500 uppercase tracking-wide">At the playhead, show</div>
          <div className="mt-1 flex flex-wrap gap-1">
            {all.map((c, k) => (
              <button
                key={c.id}
                onClick={() => pick(c.id)}
                className={clsx(
                  'h-7 px-2 rounded-md text-[12px] inline-flex items-center gap-1.5 border',
                  here === c.id
                    ? 'border-accent-400 bg-accent-400/10 text-fog-100'
                    : 'border-ink-700 hover:bg-ink-800 text-fog-300',
                )}
              >
                <span className="w-2 h-2 rounded-full" style={{ background: CAM_COLORS[k] }} />
                {c.name}
              </button>
            ))}
          </div>
          {INDEX.speakers.length > 0 && (
            <div className="mt-3 grid gap-1">
              <div className="text-[11.5px] text-fog-500 uppercase tracking-wide">
                Camera for each speaker
              </div>
              {INDEX.speakers.map(sp => (
                <label key={sp.id} className="flex items-center gap-2 text-[12.5px]">
                  <span className="w-20 truncate" style={{ color: sp.color }}>
                    {sp.name}
                  </span>
                  <select
                    value={map[sp.id] ?? ''}
                    onChange={e => setMap(m => ({ ...m, [sp.id]: e.target.value }))}
                    className="flex-1 h-7 rounded-md bg-ink-900 border border-ink-700 text-[12px] px-1.5"
                  >
                    <option value="">Automatic</option>
                    {all.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          <div className="mt-2.5 flex gap-2">
            <button
              onClick={auto}
              className="h-8 px-3 rounded-md bg-accent-400 hover:bg-accent-300 text-ink-950 text-[12.5px] font-semibold inline-flex items-center gap-1.5"
            >
              <Wand2 size={13} />
              Switch by speaker
            </button>
            {switches > 0 && (
              <button
                onClick={() =>
                  commit([
                    { type: 'setCams', author: 'user', label: 'Cleared camera switches', p: { cuts: [] } },
                  ])
                }
                className="h-8 px-3 rounded-md border border-ink-600 hover:bg-ink-800 text-[12.5px]"
              >
                Clear {switches} switch{switches > 1 ? 'es' : ''}
              </button>
            )}
          </div>
        </>
      )}
      {angles.length < 4 && (
        <button
          disabled={!!up}
          onClick={() => input.current?.click()}
          className="mt-2.5 h-8 px-3 rounded-md border border-ink-600 hover:bg-ink-800 text-[12.5px] inline-flex items-center gap-1.5 disabled:opacity-40"
        >
          <Upload size={13} />
          {angles.length ? 'Add another angle' : 'Add a camera angle'}
        </button>
      )}
    </section>
  )
}

/** A thin strip along the top of the video track: which camera is on screen through the edit. */
export function CamStrip({
  k,
  top,
  ranges,
}: {
  k: number
  top: number
  ranges: { s: number; e: number; speed?: number }[]
}) {
  const cams = useEditor(s => s.tl.cams)
  if (!cams?.angles.length) return null
  const bars: { x: number; w: number; c: string; name: string }[] = []
  const pts = camBreaks(cams)
  let acc = 0
  for (const iv of ranges) {
    const sp = iv.speed ?? 1
    const cuts = [iv.s, ...pts.filter(p => p > iv.s && p < iv.e), iv.e]
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = camAt(cams, cuts[i] + 1)
      const idx = a ? cams.angles.findIndex(x => x.id === a.id) + 1 : 0
      bars.push({
        x: acc + (cuts[i] - iv.s) / sp,
        w: (cuts[i + 1] - cuts[i]) / sp,
        c: CAM_COLORS[idx],
        name: a?.name ?? 'Main',
      })
    }
    acc += (iv.e - iv.s) / sp
  }
  return (
    <div aria-hidden className="absolute left-0 right-0 z-[5] pointer-events-none h-[3px]" style={{ top }}>
      {bars.map((b, i) => (
        <span
          key={i}
          title={b.name}
          className="absolute top-0 h-full rounded-[1px]"
          style={{
            left: b.x * k,
            width: Math.max(1, b.w * k - 1),
            background: b.c,
            opacity: b.name === 'Main' ? 0.45 : 0.95,
          }}
        />
      ))}
    </div>
  )
}
