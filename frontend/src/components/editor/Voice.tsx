/* Talk to edit. Click the mic (or hold Alt+Space), say the edit, and it is planned like a typed one.
   - Records with MediaRecorder and transcribes on the server with Whisper when the server has cloud
     transcription; otherwise uses the browser's own speech recognition.
   - Stops by itself after a second and a half of quiet, so a short command needs one click.
   - A live level meter shows the mic is hearing you. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Mic, Square } from 'lucide-react'
import clsx from 'clsx'
import { toast } from 'sonner'
import { getToken } from '../../lib/api'
import { useSession } from '../../lib/session'

type Phase = 'idle' | 'listening' | 'thinking'
const BASE: string = (import.meta as any).env?.VITE_API_URL ?? '/api'
const SR: any =
  typeof window !== 'undefined'
    ? ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition)
    : null

/** Speak a reply aloud with the browser's voice, if the creator talked to us. */
export function speak(text: string) {
  if (!('speechSynthesis' in window) || !text) return
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text.replace(/[“”"]/g, '').slice(0, 400))
  const v =
    speechSynthesis
      .getVoices()
      .find(v => /en(-|_)/i.test(v.lang) && /natural|neural|google|samantha|aria|jenny/i.test(v.name)) ??
    speechSynthesis.getVoices().find(v => /^en/i.test(v.lang))
  if (v) u.voice = v
  u.rate = 1.05
  u.pitch = 1
  speechSynthesis.speak(u)
}

export function useVoice(onText: (text: string) => void, hint: string) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [level, setLevel] = useState<number[]>(() => new Array(18).fill(0))
  const [secs, setSecs] = useState(0)
  const stopRef = useRef<() => void>(() => {})
  const cloud = useSession(
    s => s.serverUp && (s.providers?.transcribe === 'groq' || s.providers?.transcribe === 'custom'),
  )
  const supported =
    typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && (cloud || !!SR)

  const start = useCallback(async () => {
    if (phase !== 'idle') {
      stopRef.current()
      return
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      })
    } catch {
      toast.error('Microphone blocked', {
        description: 'Allow the microphone for this site in the browser’s address bar, then try again.',
      })
      return
    }
    speechSynthesis?.cancel?.()
    setPhase('listening')
    setSecs(0)
    // level meter, and auto-stop after 1.5 s of quiet once speech has started
    const ctx = new AudioContext()
    const an = ctx.createAnalyser()
    an.fftSize = 512
    ctx.createMediaStreamSource(stream).connect(an)
    const buf = new Uint8Array(an.fftSize)
    let heard = false,
      quietSince = performance.now(),
      raf = 0,
      stopped = false
    const t0 = performance.now()
    let browserText = ''
    const rec = cloud
      ? new MediaRecorder(
          stream,
          MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? { mimeType: 'audio/webm;codecs=opus' }
            : undefined,
        )
      : null
    const chunks: Blob[] = []
    const sr = !cloud && SR ? new SR() : null
    if (sr) {
      sr.lang = navigator.language || 'en-US'
      sr.interimResults = true
      sr.continuous = true
      sr.onresult = (e: any) => {
        browserText = Array.from(e.results)
          .map((r: any) => r[0].transcript)
          .join(' ')
      }
      sr.onerror = () => {}
      sr.start()
    }
    const cleanup = () => {
      cancelAnimationFrame(raf)
      stream.getTracks().forEach(t => t.stop())
      ctx.close().catch(() => {})
      setLevel(new Array(18).fill(0))
    }
    const finish = async () => {
      if (stopped) return
      stopped = true
      if (rec && rec.state !== 'inactive') {
        await new Promise<void>(r => {
          rec.onstop = () => r()
          rec.stop()
        })
      }
      if (sr) {
        await new Promise<void>(r => {
          sr.onend = () => r()
          try {
            sr.stop()
          } catch {
            r()
          }
          setTimeout(r, 900)
        })
      }
      cleanup()
      if (performance.now() - t0 < 500 || !heard) {
        setPhase('idle')
        toast('I didn’t hear anything', {
          description: 'Click the mic and say the edit, for example “cut the part about the cat”.',
        })
        return
      }
      setPhase('thinking')
      try {
        let text = browserText.trim()
        if (rec) {
          const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' })
          const t = getToken()
          const res = await fetch(`${BASE}/voice?hint=${encodeURIComponent(hint.slice(0, 200))}`, {
            method: 'POST',
            headers: { 'Content-Type': blob.type, ...(t ? { Authorization: `Bearer ${t}` } : {}) },
            body: blob,
          })
          const j = await res.json().catch(() => ({}))
          if (!res.ok) throw new Error(j.error ?? `Transcription failed (${res.status})`)
          text = String(j.text ?? '').trim()
        }
        // Whisper sometimes "hears" a stock phrase in near-silence
        if (!text || /^(thank you|thanks for watching|you)\.?$/i.test(text))
          throw new Error('I couldn’t make out the words. Try again a little closer to the mic.')
        setPhase('idle')
        onText(text)
      } catch (e) {
        setPhase('idle')
        toast.error((e as Error).message)
      }
    }
    stopRef.current = finish
    if (rec) {
      rec.ondataavailable = e => {
        if (e.data.size) chunks.push(e.data)
      }
      rec.start(250)
    }
    const tick = () => {
      an.getByteTimeDomainData(buf)
      let peak = 0
      for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128) / 128)
      const now = performance.now()
      if (peak > 0.06) {
        heard = true
        quietSince = now
      }
      setLevel(l => [...l.slice(1), Math.min(1, peak * 2.6)])
      setSecs(Math.floor((now - t0) / 1000))
      if ((heard && now - quietSince > 1500) || now - t0 > 30000) {
        finish()
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
  }, [phase, cloud, hint, onText])

  useEffect(() => () => stopRef.current(), [])
  return { phase, level, secs, start, supported }
}

export function MicButton({ voice, disabled }: { voice: ReturnType<typeof useVoice>; disabled?: boolean }) {
  const { phase, start, supported } = voice
  if (!supported) return null
  const on = phase === 'listening'
  return (
    <button
      type="button"
      onClick={start}
      disabled={disabled || phase === 'thinking'}
      aria-pressed={on}
      aria-label={on ? 'Stop and plan' : 'Speak your edit (Alt+Space)'}
      title={on ? 'Stop and plan' : 'Speak your edit (Alt+Space)'}
      className={clsx(
        'relative w-8 h-8 shrink-0 grid place-items-center rounded-md transition-colors disabled:opacity-35',
        on
          ? 'bg-coral-500 text-white'
          : 'text-fog-300 hover:text-fog-100 hover:bg-ink-750 border border-ink-600',
      )}
    >
      {on && (
        <motion.span
          className="absolute inset-0 rounded-md bg-coral-500"
          animate={{ scale: [1, 1.35], opacity: [0.55, 0] }}
          transition={{ duration: 1.1, repeat: Infinity }}
        />
      )}
      <span className="relative">{on ? <Square size={12} fill="currentColor" /> : <Mic size={15} />}</span>
    </button>
  )
}

/** Shown over the composer while listening or transcribing. */
export function VoiceOverlay({ voice }: { voice: ReturnType<typeof useVoice> }) {
  const { phase, level, secs } = voice
  return (
    <AnimatePresence>
      {phase !== 'idle' && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 z-10 rounded-lg bg-ink-850/95 backdrop-blur-sm flex items-center gap-3 px-3"
        >
          <span className="flex items-end gap-[3px] h-8">
            {level.map((v, i) => (
              <span
                key={i}
                className={clsx(
                  'w-[3px] rounded-full transition-[height] duration-75',
                  phase === 'thinking' ? 'bg-fog-500' : 'bg-coral-500',
                )}
                style={{
                  height: `${phase === 'thinking' ? 20 + 30 * Math.abs(Math.sin(i * 0.8)) : 12 + v * 88}%`,
                }}
              />
            ))}
          </span>
          <span className="min-w-0">
            <span className="block text-[13px] text-fog-100">
              {phase === 'thinking' ? 'Turning that into an edit…' : 'Listening. Say the edit…'}
            </span>
            <span className="block text-[11px] text-fog-500 font-mono">
              {phase === 'thinking'
                ? 'transcribing'
                : `0:${String(secs).padStart(2, '0')} · stops when you pause`}
            </span>
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
