import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import clsx from 'clsx'
import {
  AlignLeft,
  Captions,
  Check,
  ChevronRight,
  Clapperboard,
  CloudOff,
  History,
  Keyboard,
  Loader2,
  PenLine,
  Redo2,
  Search,
  Share2,
  Sparkles,
  Undo2,
  Upload,
} from 'lucide-react'
import { useSession } from '../lib/session'
import { fillerOps, useEditor, usePlayback } from '../store/editor'
import { seqDur, srcToTl } from '../lib/timeline'
import { SUGGESTIONS } from '../lib/agent'
import { Button, IconButton, Kbd, Logo } from '../components/ui'
import { SequenceBar, Transport } from '../components/editor/Transport'
import Preview from '../components/editor/Preview'
import Timeline from '../components/editor/Timeline'
import Transcript, { cutSelectedWords } from '../components/editor/Transcript'
import AgentPanel from '../components/editor/AgentPanel'
import { HistoryPanel, MediaPanel } from '../components/editor/SidePanels'
import { CaptionsPanel, EffectsPanel } from '../components/editor/Studio'
import { CommandPalette, ExportDialog, type Cmd } from '../components/editor/Overlays'
import { ProcessingBar } from '../components/editor/Processing'
import { CollabBar, usePresence } from '../components/editor/Collab'

type LeftTab = 'tx' | 'caps' | 'fx' | 'media' | 'hist'
type AnyTab = LeftTab | 'agent'

function useWide() {
  const q = '(min-width: 1024px)'
  const [wide, setWide] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const f = () => setWide(m.matches)
    m.addEventListener('change', f)
    return () => m.removeEventListener('change', f)
  }, [])
  return wide
}

function usePlaybackLoop() {
  const playing = usePlayback(s => s.playing)
  useEffect(() => {
    if (!playing) return
    let raf = 0,
      last = performance.now()
    const st = usePlayback.getState()
    if (st.t >= seqDur(useEditor.getState().ranges()) - 50) st.setT(0)
    const loop = (now: number) => {
      const dt = Math.min(now - last, 100)
      last = now
      const p = usePlayback.getState()
      const ed = useEditor.getState()
      const dur = seqDur(ed.ranges())
      let t = p.t + dt * p.rate
      if (p.loop) {
        // loop the marked range, else the selected clip
        const m = ed.marks
        let a: number | null = null,
          b: number | null = null
        if (m.in !== null && m.out !== null) {
          a = Math.min(m.in, m.out)
          b = Math.max(m.in, m.out)
        } else if (ed.sel?.kind === 'clip') {
          const sl = ed.sel
          a = srcToTl(ed.tl.v1, sl.s)
          b = a + (sl.e - sl.s) / (ed.tl.v1.find(x => x.s === sl.s)?.speed ?? 1)
        }
        if (a !== null && b !== null && b - a > 200 && t >= b) t = a
      }
      if (t >= dur) {
        p.setT(dur)
        p.setPlaying(false)
        return
      }
      p.setT(t)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [playing])
}

export default function Editor() {
  const nav = useNavigate()
  const { id } = useParams()
  const {
    title,
    setTitle,
    cursor,
    log,
    undo,
    redo,
    tl,
    seq,
    setSeq,
    hlRun,
    setHlRun,
    send,
    status,
    loadError,
    syncing,
    projectId,
  } = useEditor()
  usePresence()
  const mode = useSession(s => s.mode)
  const serverUp = useSession(s => s.serverUp)
  useEffect(() => {
    usePlayback.getState().setT(0)
    if (id) useEditor.getState().openRemote(id)
    else useEditor.getState().openDemo()
  }, [id])
  const wide = useWide()
  const [left, setLeft] = useState<LeftTab>('tx')
  const [mobileTab, setMobileTab] = useState<AnyTab>('agent')
  const [exportOpen, setExportOpen] = useState(false)
  const [cmdOpen, setCmdOpen] = useState(false)
  usePlaybackLoop()

  useEffect(() => () => usePlayback.getState().setPlaying(false), [])
  // clear the run highlight after a while
  useEffect(() => {
    if (!hlRun) return
    const t = setTimeout(() => setHlRun(null), 6000)
    return () => clearTimeout(t)
  }, [hlRun])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCmdOpen(o => !o)
        return
      }
      if (exportOpen || cmdOpen) return
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      const pb = usePlayback.getState()
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        e.shiftKey ? redo() : undo()
        return
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
        return
      }
      const ed = useEditor.getState()
      if (e.key === 'Escape') {
        ed.setSel(null)
        ed.setSelWords(null)
        ed.setMarks({ in: null, out: null })
        return
      }
      if (e.key === 'k' || e.key === 'K') {
        pb.setPlaying(false)
        return
      }
      if (e.key === 'l' || e.key === 'L') {
        if (!pb.playing) pb.setPlaying(true)
        else pb.setRate(pb.rate >= 2 ? 1 : pb.rate + 0.5)
        return
      }
      if (e.key === 'j' || e.key === 'J') {
        pb.setT(pb.t - 3000)
        if (!pb.playing) pb.setPlaying(true)
        return
      }
      if (e.key === 'i' || e.key === 'I') {
        ed.setMarks({ in: pb.t, out: ed.marks.out ?? null })
        return
      }
      if (e.key === 'o' || e.key === 'O') {
        ed.setMarks({ out: pb.t, in: ed.marks.in ?? 0 })
        return
      }
      if (e.key === 'x' || e.key === 'X') {
        ed.setMarks({ in: null, out: null })
        return
      }
      if (e.key === 'm' || e.key === 'M') {
        ;(window as any).__cutline?.addMarker()
        return
      }
      if (e.key === 'Home') {
        pb.setT(0)
        return
      }
      if (e.key === 'End') {
        pb.setT(seqDur(ed.ranges()))
        return
      }
      if (e.key === ' ') {
        e.preventDefault()
        pb.setPlaying(!pb.playing)
      } else if (e.key === 's' || e.key === 'S') (window as any).__cutline?.split()
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        if (useEditor.getState().selWords) cutSelectedWords()
        else (window as any).__cutline?.del()
      } else if (e.key === 'ArrowLeft') pb.setT(pb.t - (e.shiftKey ? 1000 : 33))
      else if (e.key === 'ArrowRight') pb.setT(pb.t + (e.shiftKey ? 1000 : 33))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [exportOpen, cmdOpen, undo, redo])

  const commands: Cmd[] = useMemo(
    () => [
      ...SUGGESTIONS.map(s => ({
        id: 'ai-' + s,
        group: 'Ask AI',
        label: s,
        run: () => {
          setMobileTab('agent')
          send(s)
        },
      })),
      {
        id: 'play',
        group: 'Playback',
        label: 'Play or pause',
        hint: 'Space',
        run: () => {
          const p = usePlayback.getState()
          p.setPlaying(!p.playing)
        },
      },
      {
        id: 'split',
        group: 'Edit',
        label: 'Split at playhead',
        hint: 'S',
        run: () => (window as any).__cutline?.split(),
      },
      { id: 'undo', group: 'Edit', label: 'Undo', hint: '⌘Z', run: undo },
      { id: 'redo', group: 'Edit', label: 'Redo', hint: '⇧⌘Z', run: redo },
      { id: 'export', group: 'File', label: 'Export', run: () => setExportOpen(true) },
      {
        id: 'hist',
        group: 'View',
        label: 'Show history',
        run: () => {
          setLeft('hist')
          setMobileTab('hist')
        },
      },
      {
        id: 'caps',
        group: 'View',
        label: 'Edit captions',
        run: () => {
          setLeft('caps')
          setMobileTab('caps')
        },
      },
      {
        id: 'fx',
        group: 'View',
        label: 'Transitions, colour looks and titles',
        run: () => {
          setLeft('fx')
          setMobileTab('fx')
        },
      },
      {
        id: 'main',
        group: 'View',
        label: 'Go to main edit',
        run: () => {
          setSeq('main')
          usePlayback.getState().setT(0)
        },
      },
      ...tl.shorts.map((s, i) => ({
        id: s.id,
        group: 'View',
        label: `Watch Short ${i + 1}: ${s.title}`,
        run: () => {
          setSeq(s.id)
          usePlayback.getState().setT(0)
          usePlayback.getState().setPlaying(true)
        },
      })),
      { id: 'projects', group: 'Go', label: 'Back to projects', run: () => nav('/projects') },
      {
        id: 'fillers',
        group: 'Edit',
        label: 'Remove all filler words',
        run: () => {
          const ops = fillerOps()
          if (ops.length)
            useEditor.getState().commit(ops.map(o => ({ ...o, label: `Removed ${ops.length} filler words` })))
        },
      },
      {
        id: 'marker',
        group: 'Edit',
        label: 'Add marker at playhead',
        hint: 'M',
        run: () => (window as any).__cutline?.addMarker(),
      },
      {
        id: 'loop',
        group: 'Playback',
        label: 'Toggle loop',
        run: () => usePlayback.getState().setLoop(!usePlayback.getState().loop),
      },
    ],
    [tl.shorts, undo, redo, send],
  )

  // other panels (the AI guide) can open a side panel
  useEffect(() => {
    const f = (e: Event) => {
      const id = (e as CustomEvent).detail as LeftTab
      setLeft(id)
      setMobileTab(id)
    }
    addEventListener('cutline:panel', f)
    return () => removeEventListener('cutline:panel', f)
  }, [])
  const leftContent: Record<LeftTab, JSX.Element> = {
    tx: <Transcript />,
    caps: <CaptionsPanel />,
    fx: <EffectsPanel />,
    media: <MediaPanel />,
    hist: <HistoryPanel />,
  }
  const RAIL: { id: LeftTab; label: string; icon: JSX.Element; badge?: number }[] = [
    { id: 'tx', label: 'Transcript', icon: <AlignLeft size={18} /> },
    { id: 'caps', label: 'Captions', icon: <Captions size={18} /> },
    { id: 'fx', label: 'Effects', icon: <Sparkles size={18} /> },
    { id: 'media', label: 'Media', icon: <Clapperboard size={18} /> },
    { id: 'hist', label: 'History', icon: <History size={18} />, badge: log.length },
  ]
  const saveState = projectId ? (
    syncing ? (
      <>
        <Loader2 size={12} className="animate-spin" />
        Saving
      </>
    ) : (
      <>
        <Check size={12} className="text-jade-400" />
        Saved
      </>
    )
  ) : (
    <>
      <CloudOff size={12} />
      {mode === 'online' || serverUp ? 'Demo · saved in this browser' : 'Demo · offline'}
    </>
  )

  return (
    <div className="h-full flex flex-col bg-ink-950 overflow-hidden max-lg:overflow-y-auto max-lg:h-auto max-lg:min-h-full">
      {/* top bar */}
      <header className="relative z-20 flex items-center gap-2 px-2.5 h-[52px] border-b border-ink-700 bg-ink-900/95 backdrop-blur shrink-0">
        <Link
          to="/projects"
          aria-label="Back to projects"
          title="Back to projects"
          className="grid place-items-center w-9 h-9 rounded-md hover:bg-ink-800"
        >
          <Logo label={false} size={22} />
        </Link>
        <nav aria-label="Breadcrumb" className="min-w-0 flex items-center gap-1 text-[13px]">
          <Link to="/projects" className="hidden sm:inline text-fog-400 hover:text-fog-100 transition-colors">
            Projects
          </Link>
          <ChevronRight size={14} className="hidden sm:inline text-fog-500 shrink-0" />
          <input
            value={title}
            onChange={e => setTitle(e.target.value)}
            aria-label="Project name"
            className="min-w-0 w-[min(320px,42vw)] bg-transparent rounded-md px-1.5 py-1 font-medium text-fog-100 border border-transparent hover:border-ink-600 focus:border-accent-400 outline-none truncate"
          />
        </nav>
        <span
          className="hidden md:inline-flex items-center gap-1.5 h-6 px-2 rounded-full border border-ink-700 bg-ink-850 text-[11.5px] text-fog-400 whitespace-nowrap"
          title={
            projectId
              ? 'Every edit is validated and saved on the server'
              : 'Demo project: edits are kept in this browser'
          }
        >
          {saveState}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <IconButton label="Undo (⌘Z)" disabled={!cursor} onClick={undo}>
            <Undo2 size={16} />
          </IconButton>
          <IconButton label="Redo (⇧⌘Z)" disabled={cursor >= log.length} onClick={redo}>
            <Redo2 size={16} />
          </IconButton>
          <button
            onClick={() => setCmdOpen(true)}
            className="hidden md:inline-flex items-center gap-2 h-8 pl-2.5 pr-1.5 ml-1 rounded-md border border-ink-700 bg-ink-850 text-[12.5px] text-fog-400 hover:text-fog-100 hover:border-ink-600 transition-colors"
          >
            <Search size={13} />
            Search commands<Kbd>⌘K</Kbd>
          </button>
          <span className="w-px h-5 bg-ink-700 mx-1.5 hidden md:block" />
          <CollabBar />
          <Button
            size="sm"
            variant="secondary"
            className="hidden sm:inline-flex"
            icon={<Share2 size={14} />}
            onClick={() => nav('/share/short-8')}
          >
            Share
          </Button>
          <Button size="sm" variant="agent" icon={<Upload size={14} />} onClick={() => setExportOpen(true)}>
            Export
          </Button>
        </div>
      </header>
      {status === 'ready' && <ProcessingBar />}

      {status !== 'ready' ? (
        <div className="flex-1 grid place-items-center p-10 text-center">
          {status === 'loading' ? (
            <div className="flex flex-col items-center gap-3 text-fog-400">
              <Loader2 className="animate-spin text-accent-400" size={28} />
              Opening the project…
            </div>
          ) : (
            <div>
              <div className="font-serif text-[28px]">Can’t open this project yet</div>
              <p className="text-fog-400 mt-2 max-w-[46ch]">{loadError}</p>
              <div className="mt-5 flex gap-2 justify-center">
                <Button variant="primary" onClick={() => id && useEditor.getState().openRemote(id)}>
                  Try again
                </Button>
                <Button variant="secondary" onClick={() => nav('/projects')}>
                  Projects
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : wide ? (
        <div className="flex-1 min-h-0 grid grid-cols-[52px_minmax(280px,22vw)_minmax(0,1fr)_minmax(320px,25vw)]">
          {/* icon rail */}
          <nav
            aria-label="Panels"
            className="flex flex-col items-center gap-1 py-2 border-r border-ink-700 bg-ink-900"
          >
            {RAIL.map(r => (
              <button
                key={r.id}
                aria-label={r.label}
                title={r.label}
                aria-pressed={left === r.id}
                onClick={() => setLeft(r.id)}
                className={clsx(
                  'relative w-10 h-10 grid place-items-center rounded-lg transition-colors',
                  left === r.id
                    ? 'text-fog-100 bg-ink-750'
                    : 'text-fog-500 hover:text-fog-200 hover:bg-ink-800',
                )}
              >
                {left === r.id && (
                  <motion.span
                    layoutId="rail-mark"
                    className="absolute -left-[7px] top-2 bottom-2 w-[3px] rounded-full bg-accent-400"
                  />
                )}
                {r.icon}
                {!!r.badge && (
                  <span className="absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-ink-600 text-[9.5px] leading-[15px] text-fog-200 font-mono">
                    {r.badge}
                  </span>
                )}
              </button>
            ))}
            <span className="mt-auto" />
            <IconButton label="Keyboard shortcuts" onClick={() => setCmdOpen(true)}>
              <Keyboard size={17} />
            </IconButton>
          </nav>
          <aside className="min-h-0 flex flex-col border-r border-ink-700 bg-ink-900">
            <div className="h-11 shrink-0 flex items-center px-4 border-b border-ink-700">
              <span className="eyebrow text-fog-300">{RAIL.find(r => r.id === left)!.label}</span>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto">{leftContent[left]}</div>
          </aside>
          <main className="min-h-0 min-w-0 flex flex-col bg-[radial-gradient(90%_70%_at_50%_40%,#0E1C1F,#061012)]">
            <div className="h-11 shrink-0 flex items-center gap-3 px-3 border-b border-ink-700/70">
              <SequenceBar />
            </div>
            <div className="flex-1 min-h-0 flex flex-col px-5 pt-4 pb-2">
              <Preview />
            </div>
            <div className="shrink-0 px-4 pb-3">
              <Transport />
            </div>
          </main>
          <aside className="min-h-0 flex flex-col border-l border-ink-700 bg-ink-900">
            <AgentPanel />
          </aside>
        </div>
      ) : (
        <div className="flex flex-col">
          <div className="border-b border-ink-700 px-2 py-1.5">
            <SequenceBar />
          </div>
          <div className="h-[min(58vw,44vh)] flex p-3 bg-[radial-gradient(90%_70%_at_50%_40%,#0E1C1F,#061012)]">
            <Preview />
          </div>
          <div className="px-3 pb-3">
            <Transport />
          </div>
          <div
            role="tablist"
            className="sticky top-0 z-10 flex gap-1 overflow-x-auto px-2 py-1.5 border-y border-ink-700 bg-ink-900 [scrollbar-width:none]"
          >
            {(
              [
                ['agent', 'Edit with AI', <PenLine key="a" size={14} />],
                ...RAIL.map(r => [r.id, r.label, r.icon] as const),
              ] as const
            ).map(([k, l, ic]) => (
              <button
                key={k}
                role="tab"
                aria-selected={mobileTab === k}
                onClick={() => setMobileTab(k as AnyTab)}
                className={clsx(
                  'shrink-0 h-8 px-3 rounded-md inline-flex items-center gap-1.5 text-[13px] font-medium [&_svg]:w-[14px] [&_svg]:h-[14px]',
                  mobileTab === k ? 'bg-ink-750 text-fog-100' : 'text-fog-400',
                )}
              >
                {ic}
                {l}
              </button>
            ))}
          </div>
          <div className={clsx('h-[60vh] bg-ink-900', mobileTab !== 'agent' && 'overflow-y-auto')}>
            {mobileTab === 'agent' ? <AgentPanel /> : leftContent[mobileTab as LeftTab]}
          </div>
        </div>
      )}

      {status === 'ready' && (
        <div className="shrink-0">
          <Timeline />
        </div>
      )}

      <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} />
      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} commands={commands} />
    </div>
  )
}
