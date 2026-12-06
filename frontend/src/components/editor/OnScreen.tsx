/* Search what's on screen. Every few seconds of the recording has a short description of the picture
   (made by the vision pass on the server); this searches them instantly, shows the matching frames, and
   jumps to or cuts what it finds. Anything subtler ("cut whenever he looks away") goes to the AI, which
   reads the same descriptions. */
import { useEffect, useMemo, useState } from 'react'
import { Eye, Loader2, Scissors, Sparkle } from 'lucide-react'
import { toast } from 'sonner'
import { useEditor, usePlayback } from '../../store/editor'
import { INDEX } from '../../lib/sample'
import { keptIn, srcToTl } from '../../lib/timeline'
import { mediaUrl, onEvent, req } from '../../lib/api'
import { searchFrames } from '../../../../shared/visual'
import { fmtShort } from '../../lib/format'

const EXAMPLES = ['laptop', 'smiling', 'headphones', 'close-up']

export function OnScreen() {
  const { projectId, visionRev, tl, commit, send, busy } = useEditor()
  const [q, setQ] = useState('')
  const [job, setJob] = useState<{ status: string; progress: number } | null>(null)
  const [on, setOn] = useState(true)
  const frames = INDEX?.frames ?? []
  const step = INDEX?.frameStep ?? 4000
  // remote projects: is the vision pass running, done, or not possible here?
  useEffect(() => {
    if (!projectId) {
      setJob(null)
      return
    }
    req('GET', `/projects/${projectId}/frames`)
      .then(r => {
        setOn(r.on)
        setJob(r.job)
      })
      .catch(() => {})
    return onEvent(m => {
      if (m.projectId === projectId && m.type === 'job' && m.job?.type === 'vision') setJob(m.job)
    })
  }, [projectId, visionRev])
  const hits = useMemo(
    () => (q.trim().length > 1 ? searchFrames(frames, q, step) : []),
    [q, frames, step, visionRev],
  )
  const kept = hits.filter(h => keptIn(tl.v1, (h.a + h.b) / 2))
  const jump = (src: number) => {
    const p = usePlayback.getState()
    p.setPlaying(false)
    p.setT(srcToTl(tl.v1, src))
  }
  const cut = (list: typeof hits, label: string) => {
    const ops = list
      .filter(h => keptIn(tl.v1, (h.a + h.b) / 2))
      .map(h => ({
        type: 'cut' as const,
        author: 'user' as const,
        label,
        runId: 'see' + Date.now().toString(36),
        p: { s: h.a, e: Math.min(INDEX.duration, h.b) },
      }))
    if (ops.length) commit(ops as any)
  }
  const analyse = async () => {
    try {
      await req('POST', `/projects/${projectId}/frames`)
      setJob({ status: 'queued', progress: 0 })
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const running = job && ['queued', 'claimed', 'running'].includes(job.status)
  return (
    <section>
      <h3 className="text-[13px] font-semibold mb-0.5 flex items-center gap-1.5">
        <Eye size={14} className="text-lilac-400" />
        On screen
      </h3>
      <p className="text-[12px] text-fog-500 mb-2">Search what’s visible, not just what’s said.</p>
      {!frames.length ? (
        <div className="rounded-lg border border-dashed border-ink-600 px-3 py-2.5 text-[12px] text-fog-400 leading-snug">
          {running ? (
            <span className="flex items-center gap-2">
              <Loader2 size={13} className="animate-spin" />
              Looking at the frames… {Math.round((job!.progress ?? 0) * 100)}%
            </span>
          ) : !projectId ? (
            'Frame notes appear here for uploaded videos.'
          ) : !on ? (
            <>
              Needs a <b className="text-fog-200 font-medium">GEMINI_API_KEY</b> in{' '}
              <code className="text-fog-300">backend/.env</code>.
            </>
          ) : (
            <>
              <span className="block mb-2">
                {job?.status === 'failed'
                  ? 'The last frame analysis failed.'
                  : 'This video’s frames haven’t been analysed yet.'}
              </span>
              <button
                onClick={analyse}
                className="h-7 px-2.5 rounded-md bg-ink-750 hover:bg-ink-700 text-[12px] text-fog-100"
              >
                Analyse what’s on screen
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="e.g. laptop, holding the mic, slide"
            aria-label="Search what's on screen"
            className="w-full h-8 rounded-md bg-ink-800 border border-ink-600 px-2 text-[13px] outline-none focus:border-accent-400"
          />
          {!q && (
            <div className="flex flex-wrap gap-1 mt-1.5">
              {EXAMPLES.map(x => (
                <button
                  key={x}
                  onClick={() => setQ(x)}
                  className="rounded-full border border-ink-600 px-2 h-6 text-[11.5px] text-fog-300 hover:text-fog-100"
                >
                  {x}
                </button>
              ))}
            </div>
          )}
          {q.trim().length > 1 && (
            <>
              <div className="flex items-center gap-2 mt-2 text-[12px] text-fog-400">
                <span>
                  {hits.length
                    ? `${hits.length} moment${hits.length > 1 ? 's' : ''}, ${fmtShort(hits.reduce((a, h) => a + h.b - h.a, 0))}`
                    : 'Nothing visible matches those words.'}
                </span>
                {kept.length > 1 && (
                  <button
                    onClick={() => cut(kept, `Cut every “${q.trim()}” moment`)}
                    className="ml-auto inline-flex items-center gap-1 text-coral-300 hover:text-coral-200"
                  >
                    <Scissors size={12} />
                    Cut all {kept.length}
                  </button>
                )}
              </div>
              <div className="grid gap-1.5 mt-1.5 max-h-80 overflow-y-auto pr-1">
                {hits.slice(0, 40).map(h => {
                  const isKept = keptIn(tl.v1, (h.a + h.b) / 2)
                  return (
                    <div key={h.a} className="flex gap-2 rounded-lg border border-ink-700 bg-ink-850 p-1.5">
                      <button onClick={() => jump(h.a)} className="shrink-0 relative" title="Jump here">
                        {projectId ? (
                          <img
                            src={mediaUrl(`/projects/${projectId}/frames/${Math.round(h.t / step) + 1}`)}
                            alt=""
                            loading="lazy"
                            className="w-20 aspect-video rounded object-cover bg-ink-800"
                          />
                        ) : (
                          <span className="w-20 aspect-video rounded bg-ink-800 grid place-items-center">
                            <Eye size={14} className="text-fog-500" />
                          </span>
                        )}
                        <span className="absolute left-0.5 bottom-0.5 rounded bg-black/70 px-1 text-[10px] font-mono">
                          {fmtShort(h.a)}
                        </span>
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11.5px] text-fog-300 leading-snug line-clamp-2">{h.text}</p>
                        <div className="flex gap-2 mt-1 text-[11px]">
                          <button onClick={() => jump(h.a)} className="text-accent-300 hover:text-accent-200">
                            Jump
                          </button>
                          {isKept ? (
                            <button
                              onClick={() =>
                                cut([h], `Cut ${fmtShort(h.a)}–${fmtShort(h.b)} (on screen: ${q.trim()})`)
                              }
                              className="text-fog-400 hover:text-coral-300"
                            >
                              Cut {fmtShort(h.b - h.a)}
                            </button>
                          ) : (
                            <span className="text-fog-500">already cut</span>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          )}
          <button
            disabled={busy}
            onClick={() =>
              send(
                q.trim()
                  ? `Find every moment where ${q.trim()} is on screen`
                  : 'What’s on screen in this video?',
              )
            }
            className="mt-2 inline-flex items-center gap-1 text-[12px] text-fog-400 hover:text-fog-100 disabled:opacity-40"
          >
            <Sparkle size={11} className="text-accent-400" />
            Ask the AI instead (understands “looking away”, “the slide with a chart”)
          </button>
        </>
      )}
    </section>
  )
}
