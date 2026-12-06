import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ExactPreview } from './ExactPreview'
import { useEditor, usePlayback } from '../../store/editor'
import { drawCue, drawText, drawTransition, finishLook, lookFilter } from '../../lib/fxdraw'
import { captionCues, cueAt, resolveLook, seamTransitions } from '../../../../shared/fx'
import { amp, INDEX, isSample, SENTS, sentAt, sentMid, speaker, wordAt } from '../../lib/sample'
import clsx from 'clsx'
import { route, setStudio, stopAll, syncExtras, syncMusic } from '../../lib/audio'
import { capEdits, keptIn, srcToTl, tlToSrc } from '../../lib/timeline'
import { mediaUrl } from '../../lib/api'
import { BROLL_LIBRARY } from '../../../../shared/sample'
import { focusFor } from '../../../../shared/reframe'
import { camAt } from '../../../../shared/multicam'

const base = (((import.meta as any).env?.BASE_URL as string) ?? '/') + 'media/'
/** Footage for the built-in demo episode: the two-host studio take, plus B-roll shots. */
export const DEMO_MAIN = 'studio-hd'
export const BROLL_CLIP: Record<string, string> = Object.fromEntries(BROLL_LIBRARY.map(b => [b.id, b.clip]))
const API: string = (import.meta as any).env?.VITE_API_URL ?? '/api'
/** Where a B-roll asset's footage lives: a built-in clip name, or a stock clip's URL. */
export const brollSrc = (asset: string) =>
  BROLL_CLIP[asset] ?? (/^px\d+$/.test(asset) ? `${API}/stock/${asset}/file` : 'mic')
/** Stock clips picked from Pexels: name, picture and credit, remembered on this device for the timeline. */
export interface StockMeta {
  name: string
  thumb: string
  by: string
  url: string
  dur: number
}
export const stockMeta = (): Record<string, StockMeta> => {
  try {
    return JSON.parse(localStorage.getItem('cutline-stock') ?? '{}')
  } catch {
    return {}
  }
}
export const rememberStock = (id: string, m: StockMeta) => {
  try {
    localStorage.setItem('cutline-stock', JSON.stringify({ ...stockMeta(), [id]: m }))
  } catch {
    /* full */
  }
}
export const brollPoster = (asset: string, thumb?: string) =>
  BROLL_CLIP[asset] ? poster(BROLL_CLIP[asset]) : (thumb ?? stockMeta()[asset]?.thumb ?? poster('mic'))
export const poster = (clip: string) => `${base}${clip}.jpg`
/** The demo episode's real voice track (Maya and Dev), timed word by word against the transcript. */
export const DEMO_VOICE = `${base}demo-voice.m4a`
// where each speaker sits in the wide shot, for reframing Shorts to 9:16
const SPK_X: Record<string, number> = { M: 0.86, D: 0.2 }

/** The clean picture at the playhead (colour look, no captions or text), for thumbnails. Set while the player is mounted. */
export const frameGrab: { current: ((w: number, h: number) => HTMLCanvasElement | null) | null } = {
  current: null,
}

function makeVideo(src: string) {
  const v = document.createElement('video')
  v.crossOrigin = 'anonymous'
  v.muted = true
  v.loop = true
  v.playsInline = true
  v.preload = 'auto'
  v.src = src
  return v
}
function cover(ctx: CanvasRenderingContext2D, v: HTMLVideoElement, W: number, H: number, cx = 0.5) {
  const vw = v.videoWidth,
    vh = v.videoHeight
  if (!vw) return false
  const s = Math.max(W / vw, H / vh)
  const sw = W / s,
    sh = H / s
  const sx = Math.min(vw - sw, Math.max(0, cx * vw - sw / 2)),
    sy = (vh - sh) / 2
  ctx.drawImage(v, sx, sy, sw, sh, 0, 0, W, H)
  return true
}

/** The program monitor: the project's proxy video, or for the demo episode the real studio footage kept in step with the timeline. */
export default function Preview() {
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const seq = useEditor(s => s.seq)
  const tl = useEditor(s => s.tl)
  const proxy = useEditor(s => s.media.proxy)
  const srcAR = useEditor(s => (s.media.proxy && s.media.ar) || 16 / 9)
  const vertical = seq !== 'main'
  const [box, setBox] = useState({ w: 640, h: 360 })
  const [spk, setSpk] = useState('M')
  const [buffering, setBuffering] = useState(false)
  const [camName, setCamName] = useState<string | null>(null)
  const pool = useRef(new Map<string, HTMLVideoElement>())
  const repaint = useRef<() => void>(() => {})
  // double-click a caption in the player to fix its words right there
  const cuesRef = useRef<{ cues: ReturnType<typeof captionCues>; pos: string }>({ cues: [], pos: 'bottom' })
  const [capEdit, setCapEdit] = useState<{ sent: number; text: string; pos: string } | null>(null)
  const openCapEdit = () => {
    const t = usePlayback.getState().t
    const { cues, pos } = cuesRef.current
    const cue = cueAt(cues, t) ?? cues.find(c => Math.abs(c.a - t) < 1500)
    if (!cue) return
    usePlayback.getState().setPlaying(false)
    const st = useEditor.getState()
    const s = SENTS[cue.sent]
    const kept = s
      ? s.w
          .filter(w => keptIn(st.ranges(), (w.s + w.e) / 2) && w.text !== '(speech)')
          .map(w => w.text)
          .join(' ')
      : ''
    setCapEdit({
      sent: cue.sent,
      text: st.tl.cap.tr?.lines[cue.sent] ?? capEdits(st.tl, INDEX.sentences)[cue.sent] ?? kept,
      pos,
    })
  }
  const saveCapEdit = (v: string) => {
    if (!capEdit) return
    const text = v.trim()
    const tr = useEditor.getState().tl.cap.tr
    if (text !== capEdit.text && tr) {
      useEditor.getState().commit([
        {
          type: 'captionTranslate',
          author: 'user',
          label: `Edited ${tr.lang} caption`,
          p: { tr: { ...tr, lines: { ...tr.lines, [capEdit.sent]: text } } },
        },
      ])
      setCapEdit(null)
      return
    }
    if (text !== capEdit.text)
      useEditor.getState().commit([
        {
          type: 'captionEdit',
          author: 'user',
          label: `Edited caption “${text.slice(0, 28)}${text.length > 28 ? '…' : ''}”`,
          p: { sent: capEdit.sent, text, at: sentMid(capEdit.sent) },
        },
      ])
    setCapEdit(null)
  }
  const clip = (name: string) => {
    let v = pool.current.get(name)
    if (!v) {
      const nv = makeVideo(name.includes('/') ? name : `${base}${name}.mp4`)
      v = nv
      pool.current.set(name, nv)
      const onFrame = () => {
        if (!usePlayback.getState().playing) repaint.current()
      }
      nv.addEventListener('seeked', onFrame)
      nv.addEventListener('loadeddata', onFrame)
      nv.addEventListener('waiting', () => setBuffering(true))
      nv.addEventListener('playing', () => setBuffering(false))
      nv.addEventListener('seeked', () => setBuffering(false))
    }
    return v
  }

  useLayoutEffect(() => {
    const el = stage.current
    if (!el) return
    const measure = () => {
      const ar = vertical ? 9 / 16 : srcAR
      const W = el.clientWidth,
        H = el.clientHeight
      let w = W,
        h = W / ar
      if (h > H) {
        h = H
        w = H * ar
      }
      setBox({ w: Math.floor(w), h: Math.floor(h) })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [vertical, srcAR])
  // the main edit keeps the recording's own shape: a vertical or square recording isn't cropped to 16:9
  useEffect(() => {
    if (!proxy) return
    const v = clip(mediaUrl(proxy))
    const read = () => {
      if (!v.videoWidth || !v.videoHeight) return
      const ar = Math.round((v.videoWidth / v.videoHeight) * 1000) / 1000
      const m = useEditor.getState().media
      if (m.ar !== ar) useEditor.setState({ media: { ...m, ar } })
    }
    if (v.readyState >= 1) read()
    else v.addEventListener('loadedmetadata', read, { once: true })
    return () => v.removeEventListener('loadedmetadata', read)
  }, [proxy])

  useEffect(() => {
    const cv = canvas.current!
    const dpr = Math.min(devicePixelRatio || 1, 2)
    cv.width = Math.max(1, box.w * dpr)
    cv.height = Math.max(1, box.h * dpr)
    const ctx = cv.getContext('2d')!
    const demo = isSample() || !proxy
    const main = proxy ? clip(mediaUrl(proxy)) : clip(DEMO_MAIN)
    // the demo's picture loops silently; its sound is a separate voice track that follows the edit exactly
    const voice = demo && !proxy ? clip(DEMO_VOICE) : null
    if (voice) {
      voice.muted = false
      voice.loop = false
    }
    const seeks = new WeakMap<HTMLVideoElement, number>()
    // keep a video at a time (ms); while playing let it run and only correct real drift
    const sync = (v: HTMLVideoElement, ms: number, playing: boolean, rate: number, loopLen: boolean) => {
      const dur = v.duration || 8
      const want = loopLen ? (((ms / 1000) % dur) + dur) % dur : ms / 1000
      const last = seeks.get(v) ?? 0,
        now = performance.now()
      if (playing) {
        v.playbackRate = rate
        if (v.paused) v.play().catch(() => {})
        if (Math.abs(v.currentTime - want) > 0.3 && now - last > 150) {
          v.currentTime = want
          seeks.set(v, now)
        }
      } else {
        if (!v.paused) v.pause()
        if (Math.abs(v.currentTime - want) > 0.03 && now - last > 50) {
          v.currentTime = want
          seeks.set(v, now)
        }
      }
    }
    let painted = false
    // the creative layer for this version of the edit: caption cues, transitions and text, all in timeline ms
    const st0 = useEditor.getState()
    const r0 = st0.ranges()
    const look = resolveLook(st0.tl.cap.style, st0.tl.cap.look, vertical)
    const cues =
      st0.tl.cap.on || vertical
        ? captionCues(INDEX, r0, look, capEdits(st0.tl, INDEX.sentences), st0.tl.cap.tr?.lines)
        : []
    cuesRef.current = { cues, pos: look.pos }
    const seams = seamTransitions(r0, st0.tl.fx)
    const texts = vertical ? [] : (st0.tl.texts ?? []).map(o => ({ o, a: srcToTl(r0, o.at) }))
    const grade = st0.tl.fx?.look ?? null
    // the last frame before a cut, held so a transition can blend it into the next shot
    const snap = document.createElement('canvas')
    snap.width = cv.width
    snap.height = cv.height
    let snapT: number | null = null
    // paused or scrubbing inside a transition: fetch the outgoing frame with a second, hidden player
    const ghost = makeVideo(main.src)
    let ghostFor = -1
    const fillSnap = (sm: (typeof seams)[number]) => {
      if (ghostFor === sm.at) return
      ghostFor = sm.at
      const out = r0[sm.k - 1].e - 40
      const dur = ghost.duration || main.duration || 8
      const want = demo ? (((out / 1000) % dur) + dur) % dur : out / 1000
      const grab = () => {
        const sc = snap.getContext('2d')!
        const W = snap.width,
          H = snap.height
        sc.filter = lookFilter(grade)
        cover(
          sc,
          ghost,
          W,
          H,
          vertical
            ? demo
              ? (SPK_X[sentAt(out).spk] ?? 0.5)
              : focusFor(INDEX?.focus, r0[sm.k - 1].s, r0[sm.k - 1].e)
            : 0.5,
        )
        sc.filter = 'none'
        finishLook(sc, W, H, grade, vertical)
        snapT = sm.at - 1
        run()
      }
      const go = () => {
        ghost.addEventListener('seeked', grab, { once: true })
        ghost.currentTime = want
      }
      if (ghost.readyState >= 1) go()
      else ghost.addEventListener('loadedmetadata', go, { once: true })
    }
    const draw = (pb: { t: number; playing: boolean; rate: number; skim: number | null }) => {
      const st = useEditor.getState()
      const r = st.ranges()
      const W = cv.width,
        H = cv.height
      if (!r.length) {
        ctx.fillStyle = '#030809'
        ctx.fillRect(0, 0, W, H)
        main.pause()
        voice?.pause()
        return
      }
      const live = pb.playing && pb.skim === null
      const t = pb.skim !== null && !pb.playing ? pb.skim : pb.t
      const src = tlToSrc(r, t)
      // a clip at a changed speed plays its source faster or slower
      const sp = r.find(x => src >= x.s && src < x.e)?.speed ?? 1
      let br: { asset: string; at: number } | null = null
      if (!vertical)
        for (const b of st.tl.broll) {
          const a = srcToTl(r, b.anchor)
          if (t >= a && t < a + b.dur) br = { asset: b.asset, at: t - a }
        }
      const s = sentAt(src)
      if (voice) sync(voice, src, live, pb.rate * sp, false)
      // sound: the program audio goes through Studio sound once playback has started (a click allows audio),
      // and the music bed ducks while anyone is speaking
      const mix = st.tl.audio
      if (live) route(voice ?? main)
      setStudio(!!mix?.studio)
      const speaking = INDEX.source === 'segments' ? amp(src) > 0.3 : !!(wordAt(src) || wordAt(src + 150))
      syncMusic(mix?.music ?? null, t, live, speaking, mix?.musicVol ?? 0.5, pb.rate)
      const pid = st.projectId
      syncExtras(
        pid && !vertical
          ? (st.tl.audioClips ?? [])
              .filter(c => keptIn(r, c.anchor))
              .map(c => ({
                id: c.id,
                url: mediaUrl(`/projects/${pid}/audio/${c.asset}`),
                at: srcToTl(r, c.anchor),
                dur: c.dur,
                vol: c.vol,
              }))
          : [],
        t,
        live,
        pb.rate,
      )
      if (br) {
        const bv = clip(brollSrc(br.asset))
        sync(bv, br.at, live, pb.rate, true)
        main.pause()
        ctx.filter = lookFilter(grade)
        painted = bv.readyState >= 2 && cover(ctx, bv, W, H)
        ctx.filter = 'none'
        if (!painted) {
          ctx.fillStyle = '#071012'
          ctx.fillRect(0, 0, W, H)
        }
      } else {
        // multi-cam: the picture from the camera on screen, the sound from the main recording
        const cam = !demo && pid ? camAt(st.tl.cams, src) : null
        const camV = cam ? clip(mediaUrl(`/projects/${pid}/angles/${cam.id}/proxy`)) : null
        pool.current.forEach(v => {
          if (v !== main && v !== voice && v !== camV && !v.paused) v.pause()
        })
        main.muted = demo
        sync(main, src, live, pb.rate * sp, demo)
        if (camV && cam) {
          camV.muted = true
          sync(camV, src - cam.offset, live, pb.rate * sp, false)
        }
        setCamName(n => (n === (cam?.name ?? null) ? n : (cam?.name ?? null)))
        // Shorts follow the action: one steady crop per clip, the same one the export uses (shared/reframe.ts)
        const iv = vertical && !demo ? r.find(x => src >= x.s && src < x.e) : undefined
        const cx = vertical
          ? demo
            ? (SPK_X[s.spk] ?? 0.5)
            : iv
              ? focusFor(INDEX?.focus, iv.s, iv.e)
              : 0.5
          : 0.5
        const pic = camV && camV.readyState >= 2 ? camV : main
        ctx.filter = lookFilter(grade)
        painted = pic.readyState >= 2 && cover(ctx, pic, W, H, cx)
        ctx.filter = 'none'
        if (!painted) {
          const g = ctx.createLinearGradient(0, 0, W, H)
          g.addColorStop(0, '#122327')
          g.addColorStop(1, '#061012')
          ctx.fillStyle = g
          ctx.fillRect(0, 0, W, H)
        }
      }
      finishLook(ctx, W, H, grade, vertical)
      const seam = seams.find(sm => t >= sm.at && t < sm.at + sm.ms)
      if (seam && snapT !== null && snapT < seam.at && seam.at - snapT < 700)
        drawTransition(ctx, W, H, snap, seam.kind, (t - seam.at) / seam.ms)
      else if (seam && !live) fillSnap(seam)
      else if (painted) {
        snap.getContext('2d')!.drawImage(cv, 0, 0)
        snapT = t
        ghostFor = -1
      }
      for (const x of texts) if (t >= x.a && t < x.a + x.o.dur) drawText(ctx, W, H, x.o, x.a, t, !live)
      const cue = cueAt(cues, t)
      if (cue) drawCue(ctx, W, H, cue, t, look, vertical)
      setSpk(p => (p === s.spk ? p : s.spk))
    }
    frameGrab.current = (w, h) => {
      const t = usePlayback.getState().t
      const st = useEditor.getState()
      const r = st.ranges()
      let v: HTMLVideoElement = main
      const cam = !demo && st.projectId ? camAt(st.tl.cams, tlToSrc(r, t)) : null
      if (cam) {
        const cv2 = clip(mediaUrl(`/projects/${st.projectId}/angles/${cam.id}/proxy`))
        if (cv2.readyState >= 2) v = cv2
      }
      if (!vertical)
        for (const b of st.tl.broll) {
          const a = srcToTl(r, b.anchor)
          if (t >= a && t < a + b.dur) v = clip(brollSrc(b.asset))
        }
      if (v.readyState < 2) return null
      const out = document.createElement('canvas')
      out.width = w
      out.height = h
      const c = out.getContext('2d')!
      c.filter = lookFilter(grade)
      cover(c, v, w, h)
      c.filter = 'none'
      finishLook(c, w, h, grade, false)
      return out
    }
    const run = () => draw(usePlayback.getState())
    repaint.current = run
    run()
    const unsub = usePlayback.subscribe(s => draw(s))
    // while playing, repaint every frame from the running video; while paused, repaint when a seek lands
    let raf = 0
    const loop = () => {
      if (usePlayback.getState().playing || !painted) run()
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    if (document.fonts) document.fonts.ready.then(run)
    return () => {
      unsub()
      cancelAnimationFrame(raf)
      ghost.removeAttribute('src')
      ghost.load()
    }
  }, [box, vertical, tl, seq, proxy])

  useEffect(
    () => () => {
      stopAll()
      pool.current.forEach(v => {
        v.pause()
        v.removeAttribute('src')
        v.load()
      })
      pool.current.clear()
    },
    [],
  )
  const sp = speaker(spk)
  return (
    <div ref={stage} className="relative flex-1 min-h-0 grid place-items-center">
      <motion.div
        layout
        transition={{ type: 'spring', stiffness: 260, damping: 30 }}
        className="relative rounded-md overflow-hidden bg-black shadow-[0_30px_80px_-30px_rgba(0,0,0,.9)] ring-1 ring-fog-100/10"
        style={{ width: box.w, height: box.h }}
      >
        <canvas
          ref={canvas}
          className="block w-full h-full"
          onDoubleClick={openCapEdit}
          title="Double-click a caption to edit its words"
        />
        <AnimatePresence>
          {capEdit && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className={clsx(
                'absolute inset-x-[8%] z-10',
                capEdit.pos === 'top' ? 'top-[10%]' : capEdit.pos === 'middle' ? 'top-[42%]' : 'bottom-[7%]',
              )}
            >
              <textarea
                autoFocus
                defaultValue={capEdit.text}
                aria-label="Edit this caption"
                rows={2}
                placeholder="Leave empty to hide this caption"
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    saveCapEdit((e.target as HTMLTextAreaElement).value)
                  }
                  if (e.key === 'Escape') setCapEdit(null)
                  e.stopPropagation()
                }}
                onBlur={e => saveCapEdit(e.target.value)}
                className="w-full resize-none rounded-lg bg-black/80 backdrop-blur border-2 border-accent-400 px-3 py-2 text-center text-[15px] font-semibold text-white outline-none shadow-lift"
              />
              <div className="mt-1 text-center text-[11px] text-fog-200/80">
                <kbd className="font-mono">Enter</kbd> to save · <kbd className="font-mono">Esc</kbd> to
                cancel · empty hides it
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        {/* monitor overlay: safe-area corners and the speaker on screen */}
        <div aria-hidden className="absolute inset-[6%] pointer-events-none opacity-60">
          {[
            'left-0 top-0 border-l border-t',
            'right-0 top-0 border-r border-t',
            'left-0 bottom-0 border-l border-b',
            'right-0 bottom-0 border-r border-b',
          ].map(c => (
            <span key={c} className={'absolute w-4 h-4 border-fog-100/50 ' + c} />
          ))}
        </div>
        <div className="absolute top-2.5 left-2.5 flex gap-1.5 font-mono text-[10.5px] tracking-[0.06em] uppercase">
          <span className="rounded-[3px] bg-black/55 backdrop-blur px-1.5 py-0.5 text-fog-100/90">
            {vertical ? 'Short · 9:16' : proxy ? 'Proxy 540p' : 'Program'}
          </span>
          {camName && (
            <span className="rounded-[3px] bg-lilac-400/80 text-ink-950 px-1.5 py-0.5">Cam: {camName}</span>
          )}
          <AnimatePresence mode="wait">
            <motion.span
              key={spk}
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0 }}
              className="rounded-[3px] bg-black/55 backdrop-blur px-1.5 py-0.5"
              style={{ color: sp.color }}
            >
              {sp.name}
            </motion.span>
          </AnimatePresence>
        </div>
        {buffering && (
          <span className="absolute inset-0 grid place-items-center pointer-events-none">
            <span className="w-8 h-8 rounded-full border-2 border-white/70 border-r-transparent animate-spin" />
          </span>
        )}
        <ExactPreview />
      </motion.div>
    </div>
  )
}
