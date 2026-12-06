/* Match a reference style: upload a video you made (or have the rights to); its pacing, cut rhythm, caption
   style, colour and loudness are measured, the file is deleted, and the measurements become one undoable AI run
   on this project. A side-by-side shows the reference next to the edit as it stands. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Palette, Upload, Wand2, X } from 'lucide-react'
import { toast } from 'sonner'
import { useEditor } from '../../store/editor'
import { INDEX } from '../../lib/sample'
import { onEvent, req } from '../../lib/api'
import { matchStyle, measureEdit, type StyleProfile } from '../../../../shared/style'

const s1 = (ms: number) => `${(ms / 1000).toFixed(1)} s`

export function StyleMatch() {
  const { projectId, tl, commit, reviewNow } = useEditor()
  const [profile, setProfile] = useState<StyleProfile | null>(null)
  const [job, setJob] = useState<{
    status: string
    progress: number
    step: string | null
    error: string | null
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!projectId) return
    req('GET', `/projects/${projectId}/style`)
      .then(r => {
        setProfile(r.profile)
        setJob(r.job?.status === 'done' ? null : r.job)
      })
      .catch(() => {})
    return onEvent(m => {
      if (m.projectId !== projectId) return
      if (m.type === 'job' && m.job?.type === 'style') setJob(m.job.status === 'done' ? null : m.job)
      if (m.type === 'style') {
        setProfile(m.profile)
        setJob(null)
        toast.success('Reference measured', {
          description: 'Compare it with your edit, then apply the style.',
        })
      }
    })
  }, [projectId])
  const mine = useMemo(() => measureEdit(INDEX, tl), [tl])
  if (!projectId) return null
  const upload = async (f: File) => {
    if (f.size > 500 * 1024 * 1024) {
      toast.error('The reference must be under 500 MB')
      return
    }
    setBusy(true)
    try {
      await req(
        'POST',
        `/projects/${projectId}/style?name=${encodeURIComponent(f.name.replace(/\.[a-z0-9]+$/i, ''))}`,
        undefined,
        { raw: f },
      )
      setJob({ status: 'queued', progress: 0, step: null, error: null })
    } catch (e) {
      toast.error('Couldn’t upload the reference', { description: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  const apply = () => {
    if (!profile) return
    const runId = 'style' + Date.now().toString(36)
    const m = matchStyle(profile, INDEX, tl, runId)
    if (!m.ops.length) {
      toast('Your edit already matches this style', { description: m.skipped[0] })
      return
    }
    commit(m.ops, { silent: true })
    toast.success(`Matched “${profile.name}”`, {
      description: m.changes.join('. ') + '.',
      duration: 9000,
      action: { label: 'Undo', onClick: () => useEditor.getState().revertRun(runId) },
    })
    setTimeout(() => reviewNow('after-run'), 400)
  }
  const forget = async () => {
    await req('DELETE', `/projects/${projectId}/style`).catch(() => {})
    setProfile(null)
  }
  const running = job && (job.status === 'queued' || job.status === 'running' || job.status === 'claimed')
  const rows: [string, string, string][] = profile
    ? [
        ['Picture changes', `${profile.cutsPerMin}/min`, `${mine.cutsPerMin}/min`],
        ['Typical shot', s1(profile.medianShot), s1(mine.medianShot)],
        ['Long pauses (p90)', s1(profile.pauseP90), s1(mine.pauseP90)],
        [
          'Time silent',
          `${Math.round(profile.silentShare * 100)}%`,
          `${Math.round(mine.silentShare * 100)}%`,
        ],
        ...(profile.seen
          ? [
              [
                'Captions',
                profile.seen.captions
                  ? `${profile.seen.capUpper ? 'caps, ' : ''}${profile.seen.capHighlight ? 'highlighted, ' : ''}${profile.seen.capPos ?? 'bottom'}`
                  : 'none',
                tl.cap.on ? tl.cap.style : 'off',
              ] as [string, string, string],
              ['Colour', profile.seen.look, tl.fx?.look ?? 'natural'] as [string, string, string],
            ]
          : []),
        ...(profile.lufs != null
          ? [
              [
                'Loudness',
                `${profile.lufs.toFixed(0)} LUFS`,
                tl.audio?.studio ? 'Studio sound' : 'as recorded',
              ] as [string, string, string],
            ]
          : []),
      ]
    : []
  return (
    <section>
      <h3 className="text-[13px] font-semibold mb-1 flex items-center gap-1.5">
        <Palette size={14} className="text-fog-400" />
        Match a reference style
      </h3>
      <p className="text-[12px] text-fog-400 leading-snug">
        Upload a video you made or have the rights to. Its pacing, cut rhythm, captions, colour and loudness
        are measured; the file is deleted right after and nothing from it goes into your edit.
      </p>
      <input
        ref={file}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void upload(f)
        }}
      />
      {running ? (
        <div className="mt-2 flex items-center gap-2 text-[12.5px] text-fog-300">
          <Loader2 size={14} className="animate-spin text-accent-400" />
          {job!.step ?? 'Queued'} · {Math.round((job!.progress ?? 0) * 100)}%
        </div>
      ) : job?.status === 'failed' ? (
        <p className="mt-2 text-[12.5px] text-coral-500">{job.error}</p>
      ) : null}
      {profile && !running && (
        <div className="mt-2.5 rounded-lg border border-ink-700 overflow-hidden">
          <div className="flex items-center gap-2 px-2.5 py-1.5 bg-ink-850 border-b border-ink-700">
            <span className="text-[12.5px] font-medium truncate flex-1">{profile.name}</span>
            <button
              onClick={() => void forget()}
              aria-label="Forget this reference"
              className="text-fog-500 hover:text-fog-100"
            >
              <X size={13} />
            </button>
          </div>
          <table className="w-full text-[12px]">
            <thead>
              <tr className="text-fog-500">
                <th className="text-left font-normal px-2.5 py-1"></th>
                <th className="text-left font-normal px-1">Reference</th>
                <th className="text-left font-normal px-1">Your edit</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([k, a, b]) => (
                <tr key={k} className="border-t border-ink-800">
                  <td className="px-2.5 py-1 text-fog-400">{k}</td>
                  <td className="px-1 font-mono text-fog-200">{a}</td>
                  <td className="px-1 font-mono text-fog-300">{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {profile.seen?.notes && (
            <p className="px-2.5 py-1.5 text-[11.5px] text-fog-500 border-t border-ink-800">
              {profile.seen.notes}
            </p>
          )}
        </div>
      )}
      <div className="mt-2.5 flex gap-2">
        {profile && !running && (
          <button
            onClick={apply}
            className="h-8 px-3 rounded-md bg-accent-400 hover:bg-accent-300 text-ink-950 text-[12.5px] font-semibold inline-flex items-center gap-1.5"
          >
            <Wand2 size={13} />
            Apply this style
          </button>
        )}
        <button
          disabled={busy || !!running}
          onClick={() => file.current?.click()}
          className="h-8 px-3 rounded-md border border-ink-600 hover:bg-ink-800 text-[12.5px] inline-flex items-center gap-1.5 disabled:opacity-40"
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
          {profile ? 'Another reference' : 'Upload a reference'}
        </button>
      </div>
    </section>
  )
}
