/* Exact preview. The editor draws effects (transitions, colour looks, titles, captions) with the browser's canvas,
   which is close to the export but not identical. This renders a few seconds around the playhead through the real
   export engine, at 720p so it takes seconds, and plays it over the picture: what you see is what you'll get. */
import { useEffect, useRef, useState } from 'react'
import { Loader2, ScanEye, X } from 'lucide-react'
import { toast } from 'sonner'
import { useEditor, usePlayback } from '../../store/editor'
import { ApiError, getToken, onEvent, req } from '../../lib/api'

const BASE: string = (import.meta as any).env?.VITE_API_URL ?? '/api'
type State = { id: string; pct: number; from: number; url?: string } | null

export function ExactPreview() {
  const projectId = useEditor(s => s.projectId)
  const seq = useEditor(s => s.seq)
  const [st, setSt] = useState<State>(null)
  const urlRef = useRef<string | null>(null)
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    },
    [],
  )
  useEffect(() => {
    if (!st || st.url) return
    return onEvent(m => {
      if (m.type !== 'render' || m.render?.id !== st.id) return
      if (m.render.status === 'failed') {
        toast.error('Couldn’t make the exact preview', { description: m.render.error ?? undefined })
        setSt(null)
        return
      }
      if (m.render.status !== 'ready') {
        setSt(s => s && { ...s, pct: m.render.progress ?? s.pct })
        return
      }
      // the file needs the sign-in token, so fetch it rather than pointing the video at it
      void fetch(`${BASE}/renders/${st.id}/file`, { headers: { Authorization: `Bearer ${getToken()}` } })
        .then(r => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
        .then(b => {
          if (urlRef.current) URL.revokeObjectURL(urlRef.current)
          urlRef.current = URL.createObjectURL(b)
          setSt(s => s && { ...s, url: urlRef.current! })
        })
        .catch(() => {
          toast.error('The preview was made but couldn’t be loaded.')
          setSt(null)
        })
    })
  }, [st?.id, st?.url])
  if (!projectId || seq !== 'main') return null

  const make = async () => {
    usePlayback.getState().setPlaying(false)
    const at = Math.round(usePlayback.getState().t)
    try {
      const r = await req('POST', `/projects/${projectId}/preview`, { at })
      setSt({ id: r.render.id, pct: 0, from: r.from })
    } catch (e) {
      toast.error((e as ApiError).message)
    }
  }
  const close = () => {
    setSt(null)
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current)
      urlRef.current = null
    }
  }

  return (
    <>
      <button
        onClick={make}
        disabled={!!st && !st.url}
        title="Render a few seconds around the playhead with the real export engine, to see effects exactly as they'll export"
        className="absolute top-2.5 right-2.5 z-20 h-6 px-1.5 rounded-[3px] bg-black/55 backdrop-blur text-fog-100/90 hover:bg-black/75 font-mono text-[10.5px] tracking-[0.06em] uppercase inline-flex items-center gap-1 disabled:opacity-70"
      >
        {st && !st.url ? (
          <>
            <Loader2 size={11} className="animate-spin" />
            {Math.round(st.pct * 100)}%
          </>
        ) : (
          <>
            <ScanEye size={11} />
            Exact
          </>
        )}
      </button>
      {st?.url && (
        <div className="absolute inset-0 z-30 bg-black">
          <video
            src={st.url}
            autoPlay
            controls
            playsInline
            className="w-full h-full object-contain"
            onEnded={e => {
              ;(e.target as HTMLVideoElement).currentTime = 0
            }}
          />
          <span className="absolute top-2.5 left-2.5 rounded-[3px] bg-accent-400 text-ink-950 px-1.5 py-0.5 font-mono text-[10.5px] tracking-[0.06em] uppercase">
            Exact · as exported
          </span>
          <button
            onClick={close}
            aria-label="Close the exact preview"
            className="absolute top-2 right-2 w-7 h-7 grid place-items-center rounded-md bg-black/60 text-fog-100 hover:bg-black/80"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </>
  )
}
