/* The self-check card: what looks like a mistake after an edit, each with Jump and Fix, plus Fix all. */
import { Check, ShieldCheck, Wand2 } from 'lucide-react'
import clsx from 'clsx'
import { useEditor, usePlayback, type ChatMsg } from '../../store/editor'
import { srcToTl } from '../../lib/timeline'

export function ReviewCard({ m }: { m: ChatMsg }) {
  const { fixIssues, tl, send, busy } = useEditor()
  const issues = m.review ?? []
  const fixed = new Set(m.fixed ?? [])
  const open = issues.filter(i => i.fix && !fixed.has(i.id))
  const jump = (src: number) => {
    const p = usePlayback.getState()
    p.setPlaying(false)
    p.setT(Math.max(0, srcToTl(tl.v1, src) - 1200))
  }
  return (
    <div className="rounded-lg border border-ink-700 border-l-[3px] border-l-lilac-400 bg-ink-850 p-3 mt-1">
      <div className="flex items-center gap-2">
        <ShieldCheck size={15} className="text-lilac-400" />
        <h4 className="text-[13.5px] font-semibold">Self-check</h4>
        {open.length > 1 && (
          <button
            onClick={() =>
              fixIssues(
                m.id,
                open.map(i => i.id),
              )
            }
            className="ml-auto h-7 px-2.5 rounded-md bg-accent-400 hover:bg-accent-300 text-ink-950 text-[12px] font-semibold inline-flex items-center gap-1"
          >
            <Wand2 size={12} />
            Fix all {open.length}
          </button>
        )}
      </div>
      <p className="text-[12.5px] text-fog-400 mt-1">{m.text}</p>
      <ul className="mt-2 grid gap-1.5">
        {issues.map(i => {
          const done = fixed.has(i.id)
          return (
            <li
              key={i.id}
              className={clsx('rounded-md border border-ink-700 px-2.5 py-2', done && 'opacity-60')}
            >
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[12.5px] text-fog-100 font-medium">
                    {done && <Check size={12} className="inline mr-1 text-jade-400" />}
                    {i.title}
                  </p>
                  <p className="text-[11.5px] text-fog-500 leading-snug">{i.detail}</p>
                </div>
              </div>
              <div className="flex gap-3 mt-1 text-[11.5px]">
                <button onClick={() => jump(i.at)} className="text-fog-400 hover:text-fog-100">
                  Watch
                </button>
                {i.fix && !done && (
                  <button
                    onClick={() => fixIssues(m.id, [i.id])}
                    className="text-accent-300 hover:text-accent-200"
                  >
                    {i.fix.label}
                  </button>
                )}
                {done && <span className="text-jade-400">Fixed</span>}
              </div>
            </li>
          )
        })}
      </ul>
      <button
        disabled={busy}
        onClick={() =>
          send(
            'Read the edited transcript and tell me any place where a cut broke the meaning or a sentence no longer makes sense',
          )
        }
        className="mt-2 text-[12px] text-fog-400 hover:text-fog-100 disabled:opacity-40"
      >
        Also have the AI read it for meaning →
      </button>
    </div>
  )
}
