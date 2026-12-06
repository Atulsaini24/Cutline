/* The viewfinder cursor.
   A small orange focus dot, and four camera-focus brackets that trail behind it.
   - Over anything clickable the brackets snap round it, like autofocus locking on.
   - Over text the dot becomes a razor blade (this is an editor that cuts words).
   - Over footage (data-cursor-label) a REC tag with a running timecode rides beside it.
   - Every click leaves the Cutline slash: a quick angled cut that flashes and fades.
   Mouse and trackpad only; touch devices and reduced motion keep the native cursor. */
import { useEffect, useRef } from 'react'
import gsap from 'gsap'

const SNAP = 'a, button, [role="button"], [data-cursor="frame"], input, textarea, select, label'
const TEXT = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'LI', 'DD', 'BLOCKQUOTE'])
const tc = (ms: number) => {
  const f = Math.floor(ms / (1000 / 24))
  const s = Math.floor(f / 24)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(f % 24)}`
}

export default function Cursor() {
  const dot = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const tag = useRef<HTMLDivElement>(null)
  const tagText = useRef<HTMLSpanElement>(null)
  const layer = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const fine = matchMedia('(hover: hover) and (pointer: fine)').matches
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!fine || reduce || !dot.current || !frame.current || !tag.current) return
    document.documentElement.classList.add('has-cursor')
    const d = dot.current,
      f = frame.current,
      t = tag.current
    gsap.set([d, f], { xPercent: -50, yPercent: -50 })
    gsap.set([d, f, t], { x: innerWidth / 2, y: innerHeight / 2 })

    const dx = gsap.quickTo(d, 'x', { duration: 0.09, ease: 'power3' }),
      dy = gsap.quickTo(d, 'y', { duration: 0.09, ease: 'power3' })
    const fx = gsap.quickTo(f, 'x', { duration: 0.38, ease: 'power3' }),
      fy = gsap.quickTo(f, 'y', { duration: 0.38, ease: 'power3' })
    const fw = gsap.quickTo(f, 'width', { duration: 0.38, ease: 'power3' }),
      fh = gsap.quickTo(f, 'height', { duration: 0.38, ease: 'power3' })
    const tx = gsap.quickTo(t, 'x', { duration: 0.22, ease: 'power3' }),
      ty = gsap.quickTo(t, 'y', { duration: 0.22, ease: 'power3' })

    let mx = innerWidth / 2,
      my = innerHeight / 2,
      shown = false
    let snap: HTMLElement | null = null,
      label: string | null = null,
      mode: 'dot' | 'blade' | 'snap' = 'dot'
    const t0 = performance.now()

    const setMode = (m: typeof mode) => {
      if (m === mode) return
      mode = m
      gsap.to(
        d,
        m === 'blade'
          ? { width: 2, height: 26, borderRadius: 1, duration: 0.25, ease: 'power3' }
          : m === 'snap'
            ? { width: 4, height: 4, borderRadius: 4, duration: 0.25 }
            : { width: 7, height: 7, borderRadius: 7, duration: 0.25 },
      )
      gsap.to(f, { opacity: m === 'blade' ? 0 : 1, duration: 0.2 })
      f.dataset.locked = m === 'snap' ? '1' : ''
    }
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      mx = e.clientX
      my = e.clientY
      if (!shown) {
        shown = true
        gsap.to([d, f], { autoAlpha: 1, duration: 0.3 })
      }
      dx(mx)
      dy(my)
      tx(mx + 16)
      ty(my + 16)
    }
    const over = (e: PointerEvent) => {
      const el = e.target as HTMLElement
      snap = el.closest<HTMLElement>(SNAP)
      label = el.closest<HTMLElement>('[data-cursor-label]')?.dataset.cursorLabel ?? null
      const blade =
        !snap &&
        !label &&
        (TEXT.has(el.tagName) ||
          (el.parentElement != null && TEXT.has(el.parentElement.tagName) && el.childElementCount === 0))
      setMode(snap ? 'snap' : blade ? 'blade' : 'dot')
      gsap.to(t, { autoAlpha: label && !snap ? 1 : 0, duration: 0.2 })
    }
    const tick = () => {
      if (snap && snap.isConnected) {
        const r = snap.getBoundingClientRect(),
          pad = 7
        fx(r.left + r.width / 2)
        fy(r.top + r.height / 2)
        fw(r.width + pad * 2)
        fh(r.height + pad * 2)
      } else {
        fx(mx)
        fy(my)
        fw(38)
        fh(38)
      }
      if (label && tagText.current) tagText.current.textContent = `${label} ${tc(performance.now() - t0)}`
    }
    gsap.ticker.add(tick)

    // the cut: an angled slash at the click point, then a hairline spreading out from it
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !layer.current) return
      gsap.to(f, { scale: 0.82, duration: 0.12, ease: 'power2.out' })
      const s = document.createElement('div')
      s.className =
        'absolute w-[2px] h-[44px] -ml-px -mt-[22px] rounded-full bg-accent-400 shadow-[0_0_16px_rgba(255,123,61,.9)]'
      const l = document.createElement('div')
      l.className = 'absolute h-px w-[120px] -ml-[60px] bg-accent-300/80'
      layer.current.append(s, l)
      gsap.set([s, l], { x: e.clientX, y: e.clientY })
      gsap.fromTo(
        s,
        { rotate: 14, scaleY: 0 },
        {
          scaleY: 1,
          duration: 0.16,
          ease: 'power3.out',
          onComplete: () => {
            gsap.to(s, {
              scaleY: 0,
              opacity: 0,
              duration: 0.35,
              ease: 'power2.in',
              onComplete: () => s.remove(),
            })
          },
        },
      )
      gsap.fromTo(
        l,
        { scaleX: 0, opacity: 1 },
        { scaleX: 1, opacity: 0, duration: 0.55, ease: 'expo.out', onComplete: () => l.remove() },
      )
    }
    const up = () => gsap.to(f, { scale: 1, duration: 0.5, ease: 'elastic.out(1, .45)' })
    const leave = () => {
      shown = false
      gsap.to([d, f, t], { autoAlpha: 0, duration: 0.2 })
    }

    addEventListener('pointermove', move, { passive: true })
    addEventListener('pointerover', over, { passive: true })
    addEventListener('pointerdown', down)
    addEventListener('pointerup', up)
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      document.documentElement.classList.remove('has-cursor')
      gsap.ticker.remove(tick)
      removeEventListener('pointermove', move)
      removeEventListener('pointerover', over)
      removeEventListener('pointerdown', down)
      removeEventListener('pointerup', up)
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  }, [])

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[500] hidden [html.has-cursor_&]:block">
      <div ref={layer} className="absolute inset-0" />
      {/* focus brackets */}
      <div ref={frame} className="cursor-frame absolute left-0 top-0 w-[38px] h-[38px] opacity-0 invisible">
        <i />
        <i />
        <i />
        <i />
      </div>
      {/* dot / blade */}
      <div
        ref={dot}
        className="absolute left-0 top-0 w-[7px] h-[7px] rounded-full bg-accent-400 shadow-[0_0_12px_rgba(255,123,61,.8)] opacity-0 invisible"
      />
      {/* REC tag */}
      <div ref={tag} className="absolute left-0 top-0 opacity-0 invisible">
        <span className="flex items-center gap-1.5 rounded-[3px] bg-night-900/85 backdrop-blur px-1.5 py-[3px] font-mono text-[10px] tracking-[0.08em] text-fog-100 whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-coral-500 animate-pulse" />
          <span ref={tagText} />
        </span>
      </div>
    </div>
  )
}
