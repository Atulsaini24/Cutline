/* Two rows of big type that drift in opposite directions. Scrolling pushes them harder and flips their
   direction, like jogging a shuttle wheel; filler words are struck through in orange, as the editor would. */
import { useLayoutEffect, useRef } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

const ROWS: [string, boolean][][] = [
  [
    ['Cut the', false],
    ['ums', true],
    ['Close the gaps', false],
    ['Keep every word', false],
    ['uh', true],
    ['Find the Shorts', false],
  ],
  [
    ['Caption it', false],
    ['dead air', true],
    ['One undo', false],
    ['retake', true],
    ['Your edit, your call', false],
    ['like, you know', true],
  ],
]

function Row({ items, i }: { items: [string, boolean][]; i: number }) {
  const set = (k: number) => (
    <div key={k} className="flex shrink-0 items-center" aria-hidden={k > 0}>
      {items.map(([w, cut], j) => (
        <span key={j} className="flex items-center">
          <span className={cut ? 'relative italic text-fog-500' : i ? 'italic text-fog-100' : 'text-fog-100'}>
            {w}
            {cut && (
              <span className="absolute left-[-4%] right-[-4%] top-[55%] h-[0.06em] bg-accent-400 rotate-[-3deg] shadow-[0_0_14px_rgba(255,123,61,.7)]" />
            )}
          </span>
          <span className="mx-[0.45em] inline-block w-[0.05em] h-[0.72em] rotate-[14deg] rounded-full bg-accent-400" />
        </span>
      ))}
    </div>
  )
  return (
    <div data-mrow className="flex w-max will-change-transform">
      {set(0)}
      {set(1)}
    </div>
  )
}

export default function Marquee() {
  const root = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const mm = gsap.matchMedia()
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const rows = Array.from(el.querySelectorAll<HTMLElement>('[data-mrow]'))
      const pos = rows.map(() => 0)
      let dir = 1,
        boost = 0
      const st = ScrollTrigger.create({
        trigger: el,
        start: 'top bottom',
        end: 'bottom top',
        onUpdate: self => {
          dir = self.direction
          boost = Math.min(14, Math.abs(self.getVelocity()) / 220)
        },
      })
      const tick = (_t: number, dt: number) => {
        if (!st.isActive) return
        boost *= 0.93
        rows.forEach((r, k) => {
          const half = r.scrollWidth / 2
          pos[k] -= (k ? -1 : 1) * dir * (0.045 + boost * 0.02) * dt
          pos[k] = gsap.utils.wrap(-half, 0, pos[k])
          gsap.set(r, { x: pos[k], skewX: (k ? 1 : -1) * dir * Math.min(10, boost * 1.1) })
        })
      }
      gsap.ticker.add(tick)
      return () => {
        gsap.ticker.remove(tick)
        st.kill()
      }
    })
    return () => mm.revert()
  }, [])
  return (
    <section
      ref={root}
      aria-label="What Cutline does"
      className="relative overflow-hidden bg-ink-950 py-16 md:py-24 border-y border-ink-700/70"
    >
      <div className="grid gap-2 md:gap-4 font-serif text-[56px] md:text-[112px] leading-[1.05] whitespace-nowrap select-none">
        {ROWS.map((r, i) => (
          <Row key={i} items={r} i={i} />
        ))}
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 w-[12vw] bg-gradient-to-r from-ink-950 to-transparent"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 w-[12vw] bg-gradient-to-l from-ink-950 to-transparent"
      />
    </section>
  )
}
