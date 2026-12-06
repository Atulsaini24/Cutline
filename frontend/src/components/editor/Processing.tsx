/* Shown while a project is still processing: the editor is already usable (cut, trim, B-roll, captions on the
   pauses), and the transcript fills in as it arrives. */
import { Loader2 } from 'lucide-react'
import { motion } from 'framer-motion'
import { useEditor } from '../../store/editor'
import { SRC_DUR } from '../../lib/sample'

const STEP: Record<string, string> = {
  probe: 'Reading the file',
  proxy: 'Making the preview',
  audio: 'Reading the audio',
  silences: 'Finding pauses',
  scenes: 'Finding shot changes',
  transcript: 'Transcribing',
  analysis: 'Finding fillers and retakes',
  done: 'Finishing',
}
const ts = (ms: number) => {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function ProcessingBar() {
  const p = useEditor(s => s.processing)
  if (!p) return null
  const words =
    p.upto > 0
      ? `Words are in up to ${ts(p.upto)}; the rest shows as speech blocks until it’s transcribed.`
      : 'Until the transcript arrives, speech shows as blocks between pauses.'
  return (
    <div
      role="status"
      className="shrink-0 relative border-b border-ink-700 bg-ink-850 px-4 py-1.5 flex items-center gap-2.5 text-[12.5px]"
    >
      <Loader2 size={14} className="animate-spin text-accent-400 shrink-0" />
      <span className="text-fog-200 font-medium shrink-0">
        {STEP[p.step] ?? 'Processing'} · {Math.round(p.progress * 100)}%
      </span>
      <span className="text-fog-400 truncate min-w-0">
        You can edit now: cut, trim and add B-roll. {words} Nothing you do is lost.
      </span>
      <motion.span
        className="absolute left-0 bottom-0 h-[2px] bg-accent-400/80"
        animate={{ width: `${Math.max(2, p.progress * 100)}%` }}
        transition={{ duration: 0.4 }}
      />
      {p.upto > 0 && SRC_DUR > 0 && (
        <span
          className="absolute top-0 left-0 h-[2px] bg-sky-400/70"
          style={{ width: `${(p.upto / SRC_DUR) * 100}%` }}
          title="Transcribed so far"
          aria-hidden
        />
      )}
    </div>
  )
}
