/* Editing together: who is here, inviting people, everyone's playhead on the timeline, and the AI shown as a
   collaborator (its cursor walks through the places it changed; a teammate's AI shows as "thinking").
   Presence goes over the live connection; edits go through the op log, so nothing is ever overwritten. */
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Sparkles, UserPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import clsx from 'clsx'
import { isShared, peerColor, useEditor, usePlayback, type Peer } from '../../store/editor'
import { clientId, req, sendLive } from '../../lib/api'

const initials = (n: string) =>
  n
    .split(/\s+/)
    .map(w => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || '?'
const live = (peers: Record<string, Peer>) => Object.values(peers).filter(p => Date.now() - p.at < 30000)

/** Tell the others where you are: playhead, selection, and whether your AI is working. */
export function usePresence() {
  const { projectId, members } = useEditor(s => ({ projectId: s.projectId, members: s.members }))
  useEffect(() => {
    if (!projectId || members.length < 2) return
    let last = 0,
      timer: ReturnType<typeof setTimeout> | null = null
    const send = () => {
      last = Date.now()
      timer = null
      const s = useEditor.getState(),
        p = usePlayback.getState()
      const ask = s.busy ? ([...s.chat].reverse().find(m => m.role === 'user')?.text ?? '') : ''
      sendLive({
        type: 'presence',
        projectId,
        client: clientId,
        seq: s.seq,
        t: p.t,
        playing: p.playing,
        sel: s.marks.in != null ? [s.marks.in, s.marks.out] : null,
        ai: s.busy
          ? { state: 'thinking', text: ask.slice(0, 140), t: null }
          : s.aiCursor
            ? { state: 'editing', text: s.aiCursor.label, t: s.aiCursor.t }
            : null,
      })
    }
    const soon = () => {
      if (timer) return
      timer = setTimeout(send, Math.max(0, 180 - (Date.now() - last)))
    }
    const a = usePlayback.subscribe(soon),
      b = useEditor.subscribe((s, o) => {
        if (s.busy !== o.busy || s.seq !== o.seq || s.marks !== o.marks || s.aiCursor !== o.aiCursor) soon()
      })
    send()
    const beat = setInterval(send, 10000)
    // drop people who went quiet without saying goodbye
    const sweep = setInterval(() => {
      const ps = useEditor.getState().peers
      const keep = Object.fromEntries(Object.entries(ps).filter(([, p]) => Date.now() - p.at < 30000))
      if (Object.keys(keep).length !== Object.keys(ps).length) useEditor.setState({ peers: keep })
    }, 5000)
    return () => {
      a()
      b()
      clearInterval(beat)
      clearInterval(sweep)
      if (timer) clearTimeout(timer)
    }
  }, [projectId, members.length])
}

/** Header: avatars of everyone here, and the invite popover. */
export function CollabBar() {
  const { projectId, members, me, peers, setMembers } = useEditor(s => ({
    projectId: s.projectId,
    members: s.members,
    me: s.me,
    peers: s.peers,
    setMembers: s.setMembers,
  }))
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    addEventListener('pointerdown', off)
    addEventListener('keydown', esc)
    return () => {
      removeEventListener('pointerdown', off)
      removeEventListener('keydown', esc)
    }
  }, [open])
  if (!projectId) return null
  const here = live(peers)
  const hereIds = new Set(here.map(p => p.id))
  const owner = members.find(m => m.role === 'owner')?.id === me
  const invite = async () => {
    if (!email.trim()) return
    setBusy(true)
    try {
      const r = await req('POST', `/projects/${projectId}/members`, { email: email.trim() })
      setMembers(r.members)
      setEmail('')
      toast.success('Added', {
        description: 'Send them the project link. They’ll find it in their Projects too.',
      })
    } catch (e) {
      toast.error('Couldn’t add them', { description: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  const remove = async (uid: string) => {
    try {
      const r = await req('DELETE', `/projects/${projectId}/members/${uid}`)
      setMembers(r.members)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const ais = here.filter(p => p.ai)
  return (
    <div ref={box} className="relative flex items-center gap-1.5">
      <AnimatePresence>
        {ais.slice(0, 1).map(p => (
          <motion.span
            key={p.client}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            title={p.ai!.text}
            className="hidden lg:inline-flex items-center gap-1 h-6 px-2 rounded-full bg-lilac-400/15 text-lilac-300 text-[11.5px] max-w-[220px]"
          >
            <Sparkles size={11} className="shrink-0" />
            <span className="truncate">
              {p.name.split(' ')[0]}’s AI {p.ai!.state === 'thinking' ? 'is thinking' : 'is editing'}
            </span>
          </motion.span>
        ))}
      </AnimatePresence>
      {isShared({ members }) && (
        <div className="flex -space-x-1.5">
          {here
            .filter((p, i, a) => a.findIndex(x => x.id === p.id) === i)
            .slice(0, 4)
            .map(p => (
              <span
                key={p.client}
                title={`${p.name} is here`}
                className="w-6 h-6 rounded-full grid place-items-center text-[10px] font-semibold text-ink-950 ring-2 ring-ink-900"
                style={{ background: peerColor(p.id) }}
              >
                {initials(p.name)}
              </span>
            ))}
        </div>
      )}
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title="Edit together"
        className={clsx(
          'h-8 px-2 rounded-md inline-flex items-center gap-1.5 text-[12.5px] text-fog-300 hover:bg-ink-800',
          open && 'bg-ink-750',
        )}
      >
        <UserPlus size={14} />
        <span className="hidden xl:inline">Invite</span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.15 }}
            className="absolute right-0 top-10 z-50 w-[320px] max-sm:fixed max-sm:inset-x-3 max-sm:top-14 max-sm:w-auto rounded-xl border border-ink-600 bg-ink-850 p-3.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,.9)]"
          >
            <p className="text-[13.5px] font-medium text-fog-100">Edit together</p>
            <p className="text-[11.5px] text-fog-500 leading-snug mt-0.5">
              Everyone sees each other’s playhead and edits live, and the AI works for whoever asks it. Edits
              never overwrite each other; undo takes back only your own.
            </p>
            {owner ? (
              <form
                onSubmit={e => {
                  e.preventDefault()
                  void invite()
                }}
                className="mt-2.5 flex gap-1.5"
              >
                <input
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  type="email"
                  placeholder="Their Cutline account email"
                  aria-label="Email of the person to add"
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-md bg-ink-900 border border-ink-700 text-[12.5px] outline-none focus:border-accent-400"
                />
                <button
                  disabled={busy || !email.trim()}
                  className="h-8 px-3 rounded-md bg-accent-400 hover:bg-accent-300 text-ink-950 text-[12.5px] font-semibold disabled:opacity-40"
                >
                  Add
                </button>
              </form>
            ) : (
              <p className="mt-2 text-[12px] text-fog-400">Only the owner can add people.</p>
            )}
            {owner && (
              <p className="text-[11px] text-fog-500 mt-1">
                They need a Cutline account. No email is sent, so tell them yourself.
              </p>
            )}
            <ul className="mt-3 grid gap-1">
              {members.map(m => (
                <li key={m.id} className="flex items-center gap-2 text-[12.5px]">
                  <span
                    className="relative w-6 h-6 rounded-full grid place-items-center text-[10px] font-semibold text-ink-950 shrink-0"
                    style={{ background: peerColor(m.id) }}
                  >
                    {initials(m.name)}
                    {(hereIds.has(m.id) || m.id === me) && (
                      <span className="absolute -right-0.5 -bottom-0.5 w-2 h-2 rounded-full bg-jade-400 ring-2 ring-ink-850" />
                    )}
                  </span>
                  <span className="flex-1 min-w-0 truncate">
                    {m.name}
                    {m.id === me && <span className="text-fog-500"> (you)</span>}
                  </span>
                  <span className="text-fog-500 text-[11px]">{m.role === 'owner' ? 'Owner' : 'Editor'}</span>
                  {m.role !== 'owner' && (owner || m.id === me) && (
                    <button
                      onClick={() => void remove(m.id)}
                      aria-label={m.id === me ? 'Leave this project' : `Remove ${m.name}`}
                      title={m.id === me ? 'Leave' : 'Remove'}
                      className="w-6 h-6 grid place-items-center rounded text-fog-500 hover:text-coral-500 hover:bg-ink-800"
                    >
                      <X size={12} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** Everyone else's playhead (and marked range) on the timeline, plus the AI's cursor. */
export function TimelinePeers({ k, seq }: { k: number; seq: string }) {
  const peers = useEditor(s => s.peers)
  const ai = useEditor(s => s.aiCursor)
  const here = live(peers).filter(p => p.seq === seq)
  return (
    <>
      {here.map(p => {
        const c = peerColor(p.id)
        return (
          <div key={p.client} className="absolute top-0 bottom-0 z-20 pointer-events-none">
            {p.sel && p.sel[0] != null && p.sel[1] != null && (
              <div
                className="absolute top-0 bottom-0"
                style={{
                  left: p.sel[0] * k,
                  width: Math.max(2, (p.sel[1] - p.sel[0]) * k),
                  background: c,
                  opacity: 0.08,
                }}
              />
            )}
            {p.t != null && (
              <motion.div
                className="absolute top-0 bottom-0 w-px"
                animate={{ left: p.t * k }}
                transition={{ type: 'tween', duration: p.playing ? 0.2 : 0.12 }}
                style={{ background: c }}
              >
                <span
                  className="absolute top-0 left-0 -translate-x-1/2 px-1 rounded-sm text-[9.5px] font-semibold text-ink-950 whitespace-nowrap"
                  style={{ background: c }}
                >
                  {p.name.split(' ')[0]}
                </span>
              </motion.div>
            )}
            {p.ai?.t != null && (
              <motion.div
                className="absolute top-0 bottom-0 w-[2px] bg-lilac-400"
                animate={{ left: p.ai.t * k }}
              >
                <span className="absolute top-4 left-0 -translate-x-1/2 px-1 rounded-sm text-[9.5px] font-semibold text-ink-950 bg-lilac-400 whitespace-nowrap">
                  AI
                </span>
              </motion.div>
            )}
          </div>
        )
      })}
      <AnimatePresence>
        {ai && (
          <motion.div
            key="ai"
            className="absolute top-0 bottom-0 z-20 w-[2px] bg-lilac-400 pointer-events-none shadow-[0_0_12px_rgba(167,139,250,.8)]"
            initial={{ opacity: 0, left: ai.t * k }}
            animate={{ opacity: 1, left: ai.t * k }}
            exit={{ opacity: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 30 }}
          >
            <span className="absolute top-4 left-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-lilac-400 text-ink-950 text-[10px] font-semibold whitespace-nowrap max-w-[220px] truncate">
              <Sparkles size={9} />
              {ai.label}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}
