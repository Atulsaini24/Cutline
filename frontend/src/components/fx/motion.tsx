/* A deliberately small motion kit. Everything animates transform/opacity only, runs once,
   and turns itself off under prefers-reduced-motion (MotionConfig reducedMotion="user" in App). */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { motion, useInView, useReducedMotion } from 'framer-motion'
import Lenis from 'lenis'

export const ease = [0.22, 1, 0.36, 1] as const

const reduced = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Inertial smooth scrolling for the marketing pages; shared through window.__lenis. */
export function useSmoothScroll() {
  useEffect(() => {
    if (reduced()) return
    const lenis = new Lenis({ lerp: 0.085, smoothWheel: true })
    ;(window as any).__lenis = lenis
    let raf = 0
    const loop = (t: number) => {
      lenis.raf(t)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      lenis.destroy()
      ;(window as any).__lenis = undefined
    }
  }, [])
}
export const scrollToId = (id: string) => {
  const el = document.getElementById(id)
  if (!el) return
  const l = (window as any).__lenis as Lenis | undefined
  l
    ? l.scrollTo(el, { offset: -10, duration: 1.6 })
    : el.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
export const lockScroll = (on: boolean) => {
  const l = (window as any).__lenis as Lenis | undefined
  on ? l?.stop() : l?.start()
  document.documentElement.style.overflow = on ? 'hidden' : ''
}

/** Rises a short distance and fades in the first time it scrolls into view. */
export function Reveal({
  children,
  delay = 0,
  y = 18,
  className,
  as = 'div',
}: {
  children: ReactNode
  delay?: number
  y?: number
  className?: string
  as?: 'div' | 'li' | 'section'
}) {
  const M = motion[as]
  return (
    <M
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '0px 0px -12% 0px' }}
      transition={{ duration: 0.8, ease, delay }}
    >
      {children}
    </M>
  )
}

/** Headline lines slide up from behind a mask, one after another, like type being set. */
export function Lines({
  lines,
  className,
  delay = 0,
  stagger = 0.09,
  immediate = false,
}: {
  lines: ReactNode[]
  className?: string
  delay?: number
  stagger?: number
  immediate?: boolean
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const seen = useInView(ref, { once: true, margin: '0px 0px -10% 0px' })
  const on = immediate || seen
  return (
    <span ref={ref} className={className}>
      {lines.map((l, i) => (
        <span key={i} className="block overflow-hidden pb-[0.08em] -mb-[0.08em]">
          <motion.span
            className="block"
            initial={{ y: '105%' }}
            animate={on ? { y: '0%' } : undefined}
            transition={{ duration: 0.9, ease, delay: delay + i * stagger }}
          >
            {l}
          </motion.span>
        </span>
      ))}
    </span>
  )
}

/** A hairline that draws itself across when it enters the view. */
export function Rule({ className, delay = 0 }: { className?: string; delay?: number }) {
  return (
    <motion.div
      aria-hidden
      className={'h-px bg-fog-100 origin-left ' + (className ?? '')}
      initial={{ scaleX: 0 }}
      whileInView={{ scaleX: 1 }}
      viewport={{ once: true, margin: '0px 0px -8% 0px' }}
      transition={{ duration: 1.1, ease, delay }}
    />
  )
}

/** Counts up to a number once, when visible. */
export function CountUp({
  to,
  decimals = 0,
  suffix = '',
  prefix = '',
  duration = 1.4,
}: {
  to: number
  decimals?: number
  suffix?: string
  prefix?: string
  duration?: number
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true })
  const [v, setV] = useState(to)
  useEffect(() => {
    if (!inView || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const start = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / (duration * 1000))
      setV(to * (1 - Math.pow(1 - p, 3)))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    setV(0)
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [inView, to, duration])
  return (
    <span ref={ref}>
      {prefix}
      {v.toFixed(decimals)}
      {suffix}
    </span>
  )
}

/** Route transition: letterbox bars close over the old page and open on the new one, like a cut in a film. */
export function Shutter({ children }: { children: ReactNode }) {
  const r = useReducedMotion()
  if (r) return <div className="h-full">{children}</div>
  const t = { duration: 0.42, ease: [0.76, 0, 0.24, 1] as const }
  return (
    <motion.div className="h-full" initial="shut" animate="open" exit="shut">
      <motion.div
        className="h-full"
        variants={{ shut: { opacity: 0.4, scale: 1.015 }, open: { opacity: 1, scale: 1 } }}
        transition={t}
      >
        {children}
      </motion.div>
      <div className="fixed inset-0 z-[300] pointer-events-none" aria-hidden>
        <motion.div
          className="absolute inset-x-0 top-0 h-1/2 bg-night-900 origin-top"
          variants={{ shut: { scaleY: 1 }, open: { scaleY: 0 } }}
          transition={t}
        />
        <motion.div
          className="absolute inset-x-0 bottom-0 h-1/2 bg-night-900 origin-bottom"
          variants={{ shut: { scaleY: 1 }, open: { scaleY: 0 } }}
          transition={t}
        />
        <motion.div
          className="absolute inset-x-0 top-1/2 h-px bg-accent-400"
          variants={{ shut: { scaleX: 1, opacity: 1 }, open: { scaleX: 0, opacity: 0 } }}
          transition={{ ...t, duration: 0.3 }}
        />
      </div>
    </motion.div>
  )
}
