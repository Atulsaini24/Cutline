import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, ChevronDown } from 'lucide-react'
import clsx from 'clsx'
import { Button, Segmented } from '../components/ui'
import { MarketingLayout } from '../components/site'
import { useSession } from '../lib/session'

const PLANS = [
  {
    id: 'free',
    name: 'Free',
    m: 0,
    y: 0,
    d: 'Try the editor on short recordings.',
    f: [
      '1 hour indexed per month',
      '20 AI instructions',
      '720p exports with a small watermark',
      'Full history and undo',
    ],
    cta: 'Start free',
  },
  {
    id: 'creator',
    name: 'Creator',
    m: 19,
    y: 15,
    d: 'For weekly shows and channels.',
    f: [
      '10 hours indexed per month',
      '200 AI instructions',
      '1080p and vertical Shorts',
      'Caption styles and B-roll library',
      'Review links for collaborators',
    ],
    cta: 'Choose Creator',
    hot: true,
  },
  {
    id: 'studio',
    name: 'Studio',
    m: 49,
    y: 39,
    d: 'For teams publishing every day.',
    f: [
      '40 hours indexed per month',
      'Unlimited AI instructions',
      '4K exports and priority render workers',
      'Shared projects and roles',
      'Usage and quality reports',
    ],
    cta: 'Choose Studio',
  },
]
const FAQ = [
  [
    'Does the AI change my original video?',
    'No. Your upload is never modified. The AI only adds typed edits to a timeline, and every one of them can be undone.',
  ],
  [
    'What counts as an AI instruction?',
    'Each message you send to the editor that produces a plan, whether you apply it or not. Manual edits are always free.',
  ],
  [
    'How long can recordings be?',
    'Uploads resume after interruptions, so multi-hour recordings are fine. Indexing time counts toward your monthly hours.',
  ],
  [
    'Can I cancel any time?',
    'Yes. Your projects stay readable after cancelling, and you can export what you already rendered.',
  ],
]

export default function Pricing() {
  const nav = useNavigate()
  const user = useSession(s => s.user)
  const [yearly, setYearly] = useState(true)
  const [open, setOpen] = useState<number | null>(0)
  return (
    <MarketingLayout>
      <section className="px-5 md:px-8 pt-20 md:pt-24 pb-16 max-w-[1160px] mx-auto">
        <div className="text-center">
          <h1 className="font-serif text-[48px] md:text-[80px] leading-[0.95]">Simple pricing</h1>
          <p className="mt-4 text-fog-400 text-[17px] max-w-[52ch] mx-auto">
            Pay for hours of footage, not features. Every plan includes the full editor, review flow and
            unlimited undo.
          </p>
          <div className="mt-8 inline-flex items-center gap-3">
            <Segmented
              label="Billing period"
              value={yearly}
              onChange={setYearly}
              options={[
                { id: false, label: 'Monthly' },
                { id: true, label: 'Yearly' },
              ]}
            />
            <span className="text-[13px] text-jade-400">Save 20% yearly</span>
          </div>
        </div>
        <div className="mt-12 grid md:grid-cols-3 gap-4 items-stretch">
          {PLANS.map(p => (
            <div
              key={p.id}
              className={clsx(
                'rounded-xl p-6 md:p-7 flex flex-col border',
                p.hot ? 'border-accent-400/60 bg-ink-900 shadow-glow' : 'border-ink-700 bg-ink-900',
              )}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-[18px] font-semibold">{p.name}</h3>
                {p.hot && (
                  <span className="rounded-full bg-accent-500/15 text-accent-300 text-[12px] font-medium px-2.5 py-0.5">
                    Most popular
                  </span>
                )}
              </div>
              <p className="text-fog-400 text-[14px] mt-1">{p.d}</p>
              <div className="mt-6 flex items-baseline gap-1.5">
                <span className="text-[44px] font-semibold tracking-[-0.03em] leading-none">
                  ${yearly ? p.y : p.m}
                </span>
                <span className="text-fog-400 text-[14px]">/ month</span>
              </div>
              <div className="text-[12.5px] text-fog-500 mt-1.5 h-4">
                {p.m && yearly ? `Billed yearly ($${p.y * 12})` : ''}
              </div>
              <Button
                className="w-full mt-6"
                size="md"
                variant={p.hot ? 'agent' : 'secondary'}
                onClick={() => nav(user ? '/projects' : '/signin')}
              >
                {user ? 'Open projects' : p.cta}
              </Button>
              <ul className="mt-6 pt-6 border-t border-ink-700 grid gap-3">
                {p.f.map(f => (
                  <li key={f} className="flex gap-2.5 text-[14px] text-fog-200">
                    <Check size={16} className="text-accent-300 shrink-0 mt-0.5" />
                    {f}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
      <section className="px-5 md:px-8 pb-24 max-w-[760px] mx-auto">
        <h2 className="font-serif text-[34px] md:text-[44px] leading-none">Frequently asked questions</h2>
        <div className="mt-6 divide-y divide-ink-700 border-y border-ink-700">
          {FAQ.map(([q, a], i) => (
            <div key={q}>
              <button
                onClick={() => setOpen(open === i ? null : i)}
                className="w-full flex items-center justify-between gap-4 py-5 text-left font-medium text-[15.5px] hover:text-accent-400"
                aria-expanded={open === i}
              >
                {q}
                <ChevronDown
                  size={18}
                  className={clsx('shrink-0 text-fog-400 transition-transform', open === i && 'rotate-180')}
                />
              </button>
              {open === i && <p className="pb-5 -mt-1 text-fog-400 text-[15px] leading-relaxed">{a}</p>}
            </div>
          ))}
        </div>
      </section>
    </MarketingLayout>
  )
}
