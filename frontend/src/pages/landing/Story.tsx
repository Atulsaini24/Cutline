/* The homepage story, told with real footage and one scroll-scrubbed GSAP timeline.
   The stage is a sticky 100svh box inside a tall section; ScrollTrigger maps the section's scroll to
   the timeline, so every beat plays forward and backward with the scrollbar.
   Beats: hero -> the hero shot shrinks into a timeline of takes -> a note is typed -> cuts are marked
   -> the cuts close up -> three vertical Shorts rise out -> the final frame. */
import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { SplitText } from 'gsap/SplitText'
import { ArrowRight } from 'lucide-react'
import clsx from 'clsx'
import { Button } from '../../components/ui'

gsap.registerPlugin(ScrollTrigger, SplitText)

export const media = (n: string) => `${((import.meta as any).env?.BASE_URL as string) ?? '/'}media/${n}`

/** A muted looping clip that only plays while it is on screen. */
export const Clip = forwardRef<HTMLVideoElement, { name: string; className?: string; eager?: boolean }>(
  function Clip({ name, className, eager }, fwd) {
    const ref = useRef<HTMLVideoElement | null>(null)
    useEffect(() => {
      const v = ref.current
      if (!v) return
      const io = new IntersectionObserver(
        ([e]) => {
          if (e.isIntersecting) v.play().catch(() => {})
          else v.pause()
        },
        { rootMargin: '120px' },
      )
      io.observe(v)
      return () => io.disconnect()
    }, [])
    return (
      <video
        ref={el => {
          ref.current = el
          if (typeof fwd === 'function') fwd(el)
          else if (fwd) fwd.current = el
        }}
        className={clsx('object-cover', className)}
        src={media(name + '.mp4')}
        poster={media(name + '.jpg')}
        muted
        loop
        playsInline
        preload={eager ? 'auto' : 'metadata'}
        aria-hidden
      />
    )
  },
)

/* the raw recording, as takes on a timeline; `cut` takes get marked and removed */
const TAKES = [
  { v: 'hero', w: 0.8, label: 'Cold open', cut: true, why: 'pre-roll' },
  { v: 'host', w: 1.5, label: 'Intro' },
  { v: 'duo', w: 0.9, label: 'Take 1', cut: true, why: 'retake' },
  { v: 'studio', w: 1.9, label: 'Take 2', target: true },
  { v: 'console', w: 0.7, label: 'Dead air', cut: true, why: '9.6 s pause' },
  { v: 'mic', w: 1.2, label: 'Outro' },
]
const WORDS =
  'So, um, okay — is it recording? Welcome back. Most people think a home studio costs, uh, thousands of dollars. It doesn’t.'.split(
    ' ',
  )
const STRUCK = new Set([0, 1, 2, 3, 4, 5, 6, 16])
const PROMPT = 'Tighten the intro, drop the retakes and the ums, and find me three Shorts.'
const SHORTS = [
  ['announcer-v', 'Your room is the biggest mic'],
  ['laugh-v', 'A $60 mic beat our condenser'],
  ['portrait-v', 'One soft light is enough'],
] as const

const tc = (sec: number) => {
  const f = Math.floor(sec * 24)
  const s = Math.floor(f / 24)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(f % 24)}`
}

/** Short-form caption: two-to-three words at a time, the spoken word lit up, like the exports. */
function Karaoke({ text, offset }: { text: string; offset: number }) {
  const words = text.split(' ')
  const [i, setI] = useState(offset % words.length)
  useEffect(() => {
    const id = setInterval(() => setI(x => (x + 1) % words.length), 420)
    return () => clearInterval(id)
  }, [words.length])
  const start = Math.floor(i / 3) * 3
  return (
    <>
      {words.slice(start, start + 3).map((w, k) => (
        <span
          key={start + k}
          className={clsx(
            'inline-block mx-[0.12em] transition-transform duration-150',
            start + k === i && 'text-accent-300 scale-110',
          )}
        >
          {w}
        </span>
      ))}
    </>
  )
}

/** A running camera timecode for the hero's viewfinder. */
function HeroClock() {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const t0 = performance.now()
    const f = () => {
      if (ref.current) ref.current.textContent = tc((performance.now() - t0) / 1000)
    }
    gsap.ticker.add(f)
    return () => gsap.ticker.remove(f)
  }, [])
  return (
    <span ref={ref} className="tabular-nums">
      00:00:00:00
    </span>
  )
}

function Cap({ k, n, title, children }: { k: string; n: string; title: ReactNode; children?: ReactNode }) {
  return (
    <div
      data-cap={k}
      className="absolute left-5 md:left-10 bottom-[11vh] max-w-[min(520px,88vw)] md:max-w-[46%] opacity-0 invisible"
    >
      <div data-cap-eyebrow className="eyebrow text-accent-300">
        {n}
      </div>
      <h2
        data-cap-title
        className="mt-3 font-serif text-[34px] sm:text-[46px] md:text-[clamp(44px,5vw,72px)] leading-[0.95]"
      >
        {title}
      </h2>
      {children && (
        <div
          data-cap-body
          className="mt-4 text-[15px] md:text-[16px] leading-relaxed text-fog-300 max-w-[42ch]"
        >
          {children}
        </div>
      )}
    </div>
  )
}

export default function Story({ revealed }: { revealed: boolean }) {
  const nav = useNavigate()
  const root = useRef<HTMLElement>(null)
  const heroVid = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)

  // the hero title sets itself in, letter by letter, once the opening has cut away
  useLayoutEffect(() => {
    if (!revealed || !title.current) return
    const ctx = gsap.context(() => {
      const split = new SplitText(title.current!, { type: 'lines,chars', mask: 'lines' })
      gsap.from(split.chars, {
        yPercent: 110,
        rotate: 6,
        duration: 1.1,
        ease: 'expo.out',
        stagger: 0.018,
        delay: 0.35,
      })
      gsap.from('[data-hero-fade]', {
        opacity: 0,
        y: 24,
        duration: 1,
        ease: 'power3.out',
        stagger: 0.08,
        delay: 0.9,
      })
      gsap.fromTo(
        heroVid.current,
        { scale: 1.18, filter: 'brightness(.2)' },
        { scale: 1, filter: 'brightness(1)', duration: 2.4, ease: 'expo.out' },
      )
    }, root)
    return () => ctx.revert()
  }, [revealed])

  // the scroll story
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const mm = gsap.matchMedia()
    mm.add({ reduce: '(prefers-reduced-motion: reduce)', any: '(min-width: 0px)' }, () => {
      const q = gsap.utils.selector(el)
      const slot = () => (q('[data-take="target"]')[0] as HTMLElement).getBoundingClientRect()
      const stage = () => (q('[data-stage]')[0] as HTMLElement).getBoundingClientRect()
      const inset = () => {
        const s = stage(),
          r = slot()
        return `inset(${r.top - s.top}px ${s.right - r.right}px ${s.bottom - r.bottom}px ${r.left - s.left}px round 8px)`
      }
      const typed = { n: 0 }
      const prompt = q('[data-prompt]')[0] as HTMLElement
      const cap = (k: string) => q(`[data-cap="${k}"]`)
      // every caption headline is split into masked lines that slide up like type being set
      const lines = new Map<string, Element[]>()
      q('[data-cap]').forEach(c =>
        lines.set(
          (c as HTMLElement).dataset.cap!,
          new SplitText(c.querySelector('[data-cap-title]')!, { type: 'lines', mask: 'lines' }).lines,
        ),
      )
      const show = (tl: gsap.core.Timeline, k: string, at: number, out: number) => {
        const c = cap(k),
          ls = lines.get(k)!,
          extra = q(`[data-cap="${k}"] [data-cap-eyebrow], [data-cap="${k}"] [data-cap-body]`)
        tl.set(c, { autoAlpha: 1 }, at)
        tl.fromTo(
          ls,
          { yPercent: 110, rotate: 3 },
          { yPercent: 0, rotate: 0, duration: 0.55, stagger: 0.08, ease: 'expo.out' },
          at,
        )
        tl.fromTo(
          extra,
          { autoAlpha: 0, y: 16 },
          { autoAlpha: 1, y: 0, duration: 0.4, stagger: 0.1, ease: 'power3.out' },
          at + 0.1,
        )
        tl.to(ls, { yPercent: -110, duration: 0.35, stagger: 0.05, ease: 'power2.in' }, out)
        tl.to(extra, { autoAlpha: 0, duration: 0.25 }, out)
        tl.set(c, { autoAlpha: 0 }, out + 0.45)
        tl.addLabel(k, at)
      }
      // a film cut between chapters: an orange hairline slices the frame and the picture flashes
      const slice = (tl: gsap.core.Timeline, k: number, at: number) => {
        tl.fromTo(
          q(`[data-slice="${k}"]`),
          { scaleX: 0, autoAlpha: 1 },
          { scaleX: 1, duration: 0.22, ease: 'power3.in' },
          at,
        )
        tl.to(q(`[data-slice="${k}"]`), { autoAlpha: 0, duration: 0.2 }, at + 0.22)
        tl.fromTo(
          '[data-flash]',
          { opacity: 0 },
          { opacity: 0.14, duration: 0.1, yoyo: true, repeat: 1, immediateRender: false },
          at + 0.18,
        )
      }
      // timeline velocity: the strip of takes leans into fast scrolling and springs back
      const row = q('[data-row]')[0] as HTMLElement
      const skew = { v: 0 },
        setSkew = gsap.quickSetter(row, 'skewX', 'deg'),
        clampSkew = gsap.utils.clamp(-9, 9)
      const tcEl = q('[data-tc]')[0] as HTMLElement,
        chEl = q('[data-chapter]')[0] as HTMLElement
      const NAMES: Record<string, string> = {
        raw: '01 The raw take',
        describe: '02 You describe it',
        mark: '03 It marks the cuts',
        close: '04 You approve',
        shorts: '05 It finds the Shorts',
        end: 'Final frame',
      }
      const tl = gsap.timeline({
        defaults: { ease: 'power2.inOut' },
        scrollTrigger: {
          trigger: el,
          start: 'top top',
          end: 'bottom bottom',
          scrub: 1,
          invalidateOnRefresh: true,
          onUpdate: self => {
            const v = clampSkew(self.getVelocity() / -350)
            if (Math.abs(v) > Math.abs(skew.v)) {
              skew.v = v
              gsap.to(skew, {
                v: 0,
                duration: 0.9,
                ease: 'power3',
                overwrite: true,
                onUpdate: () => setSkew(skew.v),
              })
            }
          },
        },
      })
      tl.eventCallback('onUpdate', () => {
        tcEl.textContent = tc(tl.time() * 21.6)
        const l = tl.currentLabel()
        chEl.textContent = (l && NAMES[l]) || 'Scroll to edit'
      })

      // 1. the hero shot shrinks into its slot on the timeline
      tl.to(
        '[data-hero-copy]',
        { autoAlpha: 0, y: -90, filter: 'blur(14px)', duration: 0.6, ease: 'power2.in' },
        0,
      )
      tl.to('[data-cam]', { autoAlpha: 0, scale: 1.06, duration: 0.5, ease: 'power2.in' }, 0.05)
      tl.fromTo('[data-hero-inner]', { scale: 1 }, { scale: 1.14, duration: 0.55, ease: 'power1.in' }, 0)
      tl.to('[data-hero-inner]', { scale: 1, duration: 1, ease: 'expo.out' }, 0.55)
      tl.fromTo(
        heroVid.current,
        { clipPath: 'inset(0px 0px 0px 0px round 0px)' },
        { clipPath: inset, duration: 1.4, ease: 'expo.inOut' },
        0.1,
      )
      tl.to('[data-grade]', { autoAlpha: 0, duration: 0.8 }, 0.2)
      tl.fromTo(
        q('[data-take]:not([data-take="target"])'),
        { autoAlpha: 0, y: 30, scale: 0.92 },
        { autoAlpha: 1, y: 0, scale: 1, stagger: 0.08, duration: 0.6, ease: 'power3.out' },
        0.9,
      )
      tl.fromTo('[data-ruler]', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.4 }, 1.1)
      tl.set(heroVid.current, { autoAlpha: 0 }, 1.55)
      tl.set('[data-take="target"] video', { autoAlpha: 1 }, 1.55)

      // 2. the raw take: transcript words come up under the timeline, the playhead sweeps
      show(tl, 'raw', 1.5, 2.9)
      tl.fromTo(
        q('[data-word]'),
        { autoAlpha: 0, y: 12 },
        { autoAlpha: 1, y: 0, stagger: 0.04, duration: 0.3 },
        1.7,
      )
      tl.fromTo('[data-playhead]', { left: '0%' }, { left: '100%', duration: 6.4, ease: 'none' }, 1.6)

      // 3. you describe it: the note types itself out
      slice(tl, 0, 2.95)
      show(tl, 'describe', 3.1, 4.4)
      tl.to('[data-transcript]', { opacity: 0.1, duration: 0.3 }, 3.05)
      tl.fromTo(
        '[data-note]',
        { autoAlpha: 0, y: 30, scale: 0.96 },
        { autoAlpha: 1, y: 0, scale: 1, duration: 0.5, ease: 'back.out(1.4)' },
        3.1,
      )
      tl.to(
        typed,
        {
          n: PROMPT.length,
          duration: 1.1,
          ease: 'none',
          onUpdate: () => {
            prompt.textContent = PROMPT.slice(0, Math.round(typed.n))
          },
        },
        3.25,
      )

      // 4. it marks the cuts: orange hatching sweeps across the takes it wants gone; the words strike through
      show(tl, 'mark', 4.6, 5.8)
      tl.to('[data-note]', { autoAlpha: 0, y: -20, duration: 0.4 }, 4.5)
      tl.to('[data-transcript]', { opacity: 1, duration: 0.3 }, 4.6)
      tl.fromTo(
        q('[data-blade]'),
        { left: '0%', autoAlpha: 1 },
        { left: '100%', stagger: 0.15, duration: 0.5, ease: 'power3.inOut' },
        4.6,
      )
      tl.to(q('[data-blade]'), { autoAlpha: 0, stagger: 0.15, duration: 0.15 }, 5.1)
      tl.fromTo(
        q('[data-mark]'),
        { scaleX: 0 },
        { scaleX: 1, stagger: 0.15, duration: 0.5, ease: 'power3.inOut' },
        4.6,
      )
      tl.fromTo(
        q('[data-take-flash]'),
        { opacity: 0 },
        { opacity: 0.55, yoyo: true, repeat: 1, stagger: 0.15, duration: 0.12 },
        5.05,
      )
      tl.to(
        q('[data-word="cut"]'),
        { color: '#FF7B3D', textDecorationColor: '#FF7B3D', opacity: 0.65, stagger: 0.03, duration: 0.2 },
        4.7,
      )
      tl.fromTo(
        q('[data-why]'),
        { autoAlpha: 0, y: 8 },
        { autoAlpha: 1, y: 0, stagger: 0.15, duration: 0.3 },
        4.9,
      )

      // 5. you approve: the cut takes collapse and the gaps close
      slice(tl, 1, 5.85)
      show(tl, 'close', 6.0, 7.2)
      const saved = { v: 0 },
        countEl = q('[data-count]')[0] as HTMLElement
      tl.to(
        q('[data-take="keep"], [data-take="target"]'),
        { keyframes: { scaleY: [1, 1.09, 0.97, 1] }, duration: 0.7, ease: 'none', stagger: 0.04 },
        6.55,
      )
      tl.to(
        saved,
        {
          v: 38.4,
          duration: 0.7,
          ease: 'power2.out',
          onUpdate: () => {
            countEl.textContent = saved.v.toFixed(1)
          },
        },
        6.65,
      )
      tl.to(
        q('[data-take="cut"]'),
        {
          flexGrow: 0,
          marginLeft: 0,
          marginRight: 0,
          autoAlpha: 0,
          duration: 0.9,
          ease: 'expo.inOut',
          stagger: 0.08,
        },
        6.0,
      )
      tl.to(q('[data-word="cut"]'), { autoAlpha: 0, fontSize: 0, marginRight: 0, duration: 0.6 }, 6.1)
      tl.fromTo(
        '[data-saved]',
        { autoAlpha: 0, scale: 0.8 },
        { autoAlpha: 1, scale: 1, duration: 0.4, ease: 'back.out(2)' },
        6.6,
      )

      // 6. it finds the Shorts: three vertical cuts rise out of the timeline
      slice(tl, 2, 7.25)
      show(tl, 'shorts', 7.4, 8.7)
      tl.to('[data-track]', { y: 120, scale: 0.9, autoAlpha: 0.25, duration: 0.8 }, 7.3)
      tl.to(q('[data-word]'), { autoAlpha: 0, duration: 0.3 }, 7.3)
      tl.to('[data-saved]', { autoAlpha: 0, duration: 0.3 }, 7.3)
      tl.fromTo(
        q('[data-short]'),
        { autoAlpha: 0, yPercent: 60, rotateY: (i: number) => (i - 1) * -40, rotateX: 25 },
        {
          autoAlpha: 1,
          yPercent: 0,
          rotateY: (i: number) => (i - 1) * -10,
          rotateX: 0,
          stagger: 0.14,
          duration: 0.9,
          ease: 'expo.out',
        },
        7.45,
      )

      // 7. final frame
      tl.to(
        q('[data-short]'),
        { yPercent: -30, autoAlpha: 0, stagger: 0.06, duration: 0.6, ease: 'power2.in' },
        8.8,
      )
      tl.to('[data-track]', { autoAlpha: 0, duration: 0.4 }, 8.8)
      tl.fromTo(
        '[data-outro-bg]',
        { autoAlpha: 0, scale: 1.25 },
        { autoAlpha: 1, scale: 1, duration: 1.2, ease: 'expo.out' },
        9.0,
      )
      const outroChars = new SplitText(q('[data-outro] h2')[0], { type: 'words,chars' }).chars
      tl.set('[data-outro]', { autoAlpha: 1 }, 9.2)
      tl.fromTo(
        outroChars,
        { yPercent: 90, rotateX: -95, autoAlpha: 0, transformOrigin: '50% 100% -30px' },
        { yPercent: 0, rotateX: 0, autoAlpha: 1, stagger: 0.03, duration: 0.7, ease: 'expo.out' },
        9.25,
      )
      tl.fromTo(
        '[data-outro-cta]',
        { autoAlpha: 0, y: 30 },
        { autoAlpha: 1, y: 0, duration: 0.5, ease: 'power3.out' },
        9.75,
      )
      tl.addLabel('end', 9.0)
      tl.to({}, { duration: 0.5 })

      // progress HUD
      tl.fromTo('[data-progress]', { scaleX: 0 }, { scaleX: 1, ease: 'none', duration: tl.duration() }, 0)
    })
    mm.add('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)', () => {
      const w = el.querySelector('[data-shorts]') as HTMLElement
      const rx = gsap.quickTo(w, 'rotateX', { duration: 0.8, ease: 'power3' }),
        ry = gsap.quickTo(w, 'rotateY', { duration: 0.8, ease: 'power3' })
      const mv = (e: PointerEvent) => {
        ry((e.clientX / innerWidth - 0.5) * 18)
        rx((e.clientY / innerHeight - 0.5) * -12)
      }
      addEventListener('pointermove', mv, { passive: true })
      return () => removeEventListener('pointermove', mv)
    })
    const ro = new ResizeObserver(() => ScrollTrigger.refresh())
    ro.observe(document.body)
    return () => {
      ro.disconnect()
      mm.revert()
    }
  }, [])

  return (
    <section ref={root} id="how" className="relative h-[900vh] bg-ink-950">
      <div data-stage className="sticky top-0 h-[100svh] overflow-clip [perspective:1400px]">
        {/* outro background: the mic macro */}
        <div data-outro-bg className="absolute inset-0 opacity-0 invisible">
          <Clip name="mic" className="absolute inset-0 w-full h-full" />
          <div className="absolute inset-0 bg-[radial-gradient(70%_70%_at_50%_50%,rgba(6,16,18,.35),rgba(6,16,18,.92))]" />
        </div>

        {/* the timeline of takes */}
        <div data-track className="absolute inset-x-5 md:inset-x-10 top-[24vh] md:top-[22vh]">
          <div
            data-ruler
            className="flex justify-between font-mono text-[10.5px] text-fog-500 mb-2 opacity-0"
          >
            <span>00:00</span>
            <span>01:12</span>
            <span>02:24</span>
            <span>03:36</span>
            <span>04:48</span>
          </div>
          <div className="relative">
            <div data-row className="flex h-[22vh] md:h-[26vh] will-change-transform">
              {TAKES.map((t, i) => (
                <div
                  key={i}
                  data-cursor-label={t.label.toUpperCase()}
                  data-take={t.target ? 'target' : t.cut ? 'cut' : 'keep'}
                  className="relative mx-[3px] first:ml-0 last:mr-0 min-w-0 rounded-lg overflow-hidden bg-night-800 ring-1 ring-fog-100/10"
                  style={{ flexGrow: t.w, flexBasis: 0 }}
                >
                  <Clip
                    name={t.v}
                    className={clsx('absolute inset-0 w-full h-full', t.target && 'opacity-0')}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent" />
                  <span className="absolute left-2 bottom-1.5 font-mono text-[10.5px] text-fog-100/90 truncate max-w-[90%]">
                    {t.label}
                  </span>
                  {t.cut && (
                    <>
                      <div
                        data-mark
                        className="absolute inset-0 hatch origin-left ring-2 ring-inset ring-accent-400"
                        style={{ transform: 'scaleX(0)' }}
                      />
                      <div
                        data-take-flash
                        className="absolute inset-0 bg-accent-200 mix-blend-screen opacity-0"
                      />
                      <div
                        data-blade
                        className="absolute -top-2 -bottom-2 w-[2px] -ml-px bg-[#FFE3CF] shadow-[0_0_18px_4px_rgba(255,123,61,.85)] opacity-0"
                        style={{ left: 0 }}
                      />
                      <span
                        data-why
                        className="absolute top-2 left-2 rounded bg-accent-400 px-1.5 py-0.5 font-mono text-[10.5px] text-ink-950 opacity-0"
                      >
                        cut · {t.why}
                      </span>
                    </>
                  )}
                </div>
              ))}
            </div>
            <div data-playhead className="absolute -top-3 -bottom-3 w-px bg-accent-400" style={{ left: 0 }}>
              <span className="absolute -top-1 -left-[5px] w-[11px] h-[11px] bg-accent-400 [clip-path:polygon(0_0,100%_0,50%_100%)]" />
            </div>
          </div>
          <div className="relative mt-6">
            <p
              data-transcript
              className="md:ml-auto md:w-[44%] font-serif text-[20px] md:text-[24px] lg:text-[28px] leading-[1.35] text-fog-200"
            >
              {WORDS.map((w, i) => (
                <span
                  key={i}
                  data-word={STRUCK.has(i) ? 'cut' : 'keep'}
                  className={clsx(
                    'inline-block mr-[0.28em] opacity-0',
                    STRUCK.has(i) && 'line-through decoration-transparent decoration-2',
                  )}
                >
                  {w}
                </span>
              ))}
            </p>
            <div
              data-note
              className="absolute inset-x-0 top-0 md:left-auto md:w-[44%] rounded-xl border border-ink-600 bg-ink-900/95 backdrop-blur-md p-4 md:p-5 shadow-print opacity-0 invisible"
            >
              <div className="eyebrow">Your note</div>
              <p className="mt-2 text-[15px] md:text-[18px] leading-relaxed min-h-[3em]">
                <span data-prompt />
                <span className="inline-block w-[2px] h-[1.05em] align-[-3px] ml-0.5 bg-accent-400 animate-pulse" />
              </p>
              <div className="mt-2 flex justify-end">
                <span className="rounded-md bg-accent-400 px-3 py-1.5 text-[13px] font-medium text-ink-950">
                  Plan the edit
                </span>
              </div>
            </div>
          </div>
          <div
            data-saved
            className="mt-5 md:ml-auto md:w-fit md:flex inline-flex items-center gap-3 rounded-full border border-accent-400/50 bg-accent-400/10 px-4 py-2 font-mono text-[13px] text-accent-200 opacity-0 invisible"
          >
            3 cuts applied · −<span data-count>0.0</span> s · one undo to put it back
          </div>
        </div>

        {/* Shorts */}
        <div
          data-shorts
          className="absolute inset-0 flex items-center justify-center md:justify-end md:pr-10 gap-3 md:gap-6 pt-[6vh] [transform-style:preserve-3d]"
        >
          {SHORTS.map(([v, cap], i) => (
            <div
              key={v}
              data-short
              data-cursor-label={`SHORT ${i + 1}`}
              className="relative h-[58vh] md:h-[52vh] aspect-[9/16] max-w-[30vw] md:max-w-[17vw] rounded-2xl overflow-hidden ring-1 ring-fog-100/15 shadow-print opacity-0 invisible"
            >
              <Clip name={v} className="absolute inset-0 w-full h-full" />
              <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/75 to-transparent" />
              <span className="absolute inset-x-3 bottom-[12%] text-center text-[13px] md:text-[20px] font-extrabold leading-tight text-white [text-shadow:0_2px_0_rgba(0,0,0,.5)]">
                <Karaoke text={cap} offset={i * 2} />
              </span>
              <span className="absolute top-3 left-3 rounded bg-black/55 px-1.5 py-0.5 font-mono text-[10.5px] text-fog-100">
                Short {i + 1} · 0:3{i + 2}
              </span>
            </div>
          ))}
        </div>

        {/* the hero shot, full bleed; it becomes one take on the timeline */}
        <div
          ref={heroVid}
          data-cursor-label="TAKE 2"
          className="absolute inset-0 overflow-hidden will-change-[clip-path]"
        >
          <div data-hero-inner className="absolute inset-0">
            <Clip name="studio-hd" eager className="absolute inset-0 w-full h-full hidden md:block" />
            <Clip name="hero" className="absolute inset-0 w-full h-full object-[50%_30%] md:hidden" />
          </div>
        </div>
        {/* colour grade over the hero: teal shadows, warm highlights, letterbox */}
        <div data-grade className="absolute inset-0 pointer-events-none">
          <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(6,16,18,.55),rgba(6,16,18,.1)_40%,rgba(6,16,18,.85))]" />
          <div className="absolute inset-0 mix-blend-soft-light bg-[linear-gradient(120deg,rgba(0,120,130,.55),rgba(255,140,60,.35))]" />
        </div>

        {/* camera viewfinder over the hero */}
        <div
          data-cam
          aria-hidden
          className="absolute inset-0 pointer-events-none font-mono text-[11px] tracking-[0.1em] text-fog-100/85"
        >
          <div
            data-hero-fade
            className="absolute inset-x-[4vw] top-[calc(4.5vh+76px)] bottom-[8vh] hidden md:block"
          >
            {[
              'left-0 top-0 border-l border-t',
              'right-0 top-0 border-r border-t',
              'left-0 bottom-0 border-l border-b',
              'right-0 bottom-0 border-r border-b',
            ].map(c => (
              <span key={c} className={'absolute w-7 h-7 border-fog-100/70 ' + c} />
            ))}
            <span className="absolute left-1/2 top-[42%] w-5 h-px -ml-2.5 bg-fog-100/50" />
            <span className="absolute left-1/2 top-[42%] h-5 w-px -mt-2.5 bg-fog-100/50" />
          </div>
          <div
            data-hero-fade
            className="absolute left-5 md:left-[calc(4vw+18px)] top-[calc(4.5vh+76px)] md:top-[calc(4.5vh+94px)] flex items-center gap-2"
          >
            <span className="w-2 h-2 rounded-full bg-coral-500 animate-pulse" />
            REC <HeroClock />
          </div>
          <div
            data-hero-fade
            className="absolute right-5 md:right-[calc(4vw+18px)] top-[calc(4.5vh+76px)] md:top-[calc(4.5vh+94px)] hidden sm:flex gap-5"
          >
            <span>1080P</span>
            <span>24 FPS</span>
            <span>ISO 800</span>
            <span className="text-accent-300">CAM A</span>
          </div>
        </div>

        {/* hero copy */}
        <div data-hero-copy className="absolute inset-x-5 md:inset-x-10 bottom-[10vh]">
          <div data-hero-fade className="eyebrow text-accent-300 flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-accent-400 animate-pulse" /> AI video editor · for
            long recordings
          </div>
          <h1
            ref={title}
            className="mt-4 font-serif text-[13vw] sm:text-[11vw] lg:text-[9.4vw] leading-[0.86] tracking-[-0.025em] [text-shadow:0_4px_40px_rgba(0,0,0,.35)]"
            style={{ visibility: revealed ? 'visible' : 'hidden' }}
          >
            Edit video
            <br />
            by <i className="text-accent-400">describing</i> it.
          </h1>
          <div data-hero-fade className="mt-6 flex flex-wrap items-end justify-between gap-6">
            <p className="max-w-[46ch] text-[16px] md:text-[18px] leading-relaxed text-fog-100/90">
              Upload a long recording, write what you want, and watch the cut take shape on a real timeline.
              Every change is yours to keep or undo.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button size="lg" variant="agent" onClick={() => nav('/editor')}>
                Open the demo <ArrowRight size={16} />
              </Button>
              <Button size="lg" variant="secondary" onClick={() => nav('/upload')}>
                Upload a video
              </Button>
            </div>
          </div>
        </div>

        {/* captions */}
        <Cap
          k="raw"
          n="01 — The raw take"
          title={
            <>
              Hours of footage.
              <br />
              <i className="text-fog-300">Minutes worth keeping.</i>
            </>
          }
        >
          Retakes, ums, dead air, the bit before you hit record. Cutline transcribes and times every word.
        </Cap>
        <Cap
          k="describe"
          n="02 — You describe it"
          title={
            <>
              Brief it like
              <br />
              <i>you’d brief an editor.</i>
            </>
          }
        />
        <Cap
          k="mark"
          n="03 — It marks the cuts"
          title={
            <>
              Proposed,
              <br />
              <i className="text-accent-400">never made for you.</i>
            </>
          }
        >
          Every suggestion is shown on the timeline first. Untick anything you want to keep.
        </Cap>
        <Cap
          k="close"
          n="04 — You approve"
          title={
            <>
              One click.
              <br />
              <i>The gaps close.</i>
            </>
          }
        >
          Applied as a single step, so a single undo puts all of it back.
        </Cap>
        <Cap
          k="shorts"
          n="05 — It finds the Shorts"
          title={
            <>
              Three vertical cuts,
              <br />
              <i>captioned.</i>
            </>
          }
        />

        {/* outro */}
        <div
          data-outro
          className="absolute inset-x-5 top-1/2 -translate-y-1/2 text-center opacity-0 invisible"
        >
          <h2 className="font-serif text-[56px] sm:text-[80px] md:text-[128px] leading-[0.88] [perspective:800px]">
            Your edit.
            <br />
            <i className="text-accent-400">Your call.</i>
          </h2>
          <div data-outro-cta className="mt-8 flex justify-center">
            <Button size="lg" variant="agent" onClick={() => nav('/editor')}>
              Try it on the demo <ArrowRight size={16} />
            </Button>
          </div>
        </div>

        {/* chapter cuts */}
        {[0, 1, 2].map(k => (
          <div
            key={k}
            data-slice={k}
            aria-hidden
            className="absolute inset-x-0 top-1/2 h-[2px] -mt-px bg-accent-400 origin-left shadow-[0_0_24px_rgba(255,123,61,.9)] opacity-0 invisible pointer-events-none"
          />
        ))}
        <div data-flash aria-hidden className="absolute inset-0 bg-[#FFE3CF] opacity-0 pointer-events-none" />

        {/* letterbox + HUD */}
        <div aria-hidden className="absolute inset-x-0 top-0 h-[4.5vh] bg-night-900 pointer-events-none" />
        <div className="absolute inset-x-0 bottom-0 h-[6vh] bg-night-900 flex items-center gap-4 px-5 md:px-10 font-mono text-[11px] text-fog-400">
          <span className="text-accent-300">● REC</span>
          <span data-tc className="tabular-nums text-fog-300">
            00:00:00:00
          </span>
          <span className="relative flex-1 h-px bg-fog-100/15">
            <span
              data-progress
              className="absolute inset-0 bg-accent-400 origin-left"
              style={{ transform: 'scaleX(0)' }}
            />
          </span>
          <span data-chapter className="hidden sm:inline min-w-[160px] text-right">
            Scroll to edit
          </span>
        </div>
      </div>
    </section>
  )
}
