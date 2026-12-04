import { forwardRef, useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import clsx from 'clsx'

type Variant = 'primary' | 'secondary' | 'ghost' | 'agent' | 'danger'
const variants: Record<Variant, string> = {
  primary: 'bg-fog-100 text-ink-950 hover:bg-white',
  secondary: 'bg-ink-800 text-fog-100 border border-ink-600 hover:bg-ink-750 hover:border-ink-500',
  ghost: 'text-fog-300 hover:bg-ink-800 hover:text-fog-100',
  agent: 'bg-accent-500 text-white hover:bg-accent-400 shadow-[inset_0_1px_0_rgba(255,255,255,.15)]',
  danger: 'bg-coral-500/10 text-coral-400 border border-coral-500/25 hover:bg-coral-500/20',
}
export interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: Variant; size?: 'sm' | 'md' | 'lg'; icon?: ReactNode }
export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = 'secondary', size = 'md', icon, className, children, ...rest }, ref) {
  return (
    <button ref={ref} {...rest}
      className={clsx('inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-colors disabled:opacity-40 disabled:pointer-events-none',
        size === 'sm' && 'h-8 px-3 text-[13px]', size === 'md' && 'h-9 px-4 text-[14px]', size === 'lg' && 'h-11 px-5 text-[15px]',
        variants[variant], className)}>
      {icon}{children}
    </button>
  )
})

export function IconButton({ label, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button aria-label={label} title={label} {...rest}
      className={clsx('grid place-items-center w-8 h-8 rounded-md text-fog-300 hover:bg-ink-750 hover:text-fog-100 transition-colors disabled:opacity-30 disabled:pointer-events-none', className)}>
      {children}
    </button>
  )
}

export const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="inline-grid place-items-center min-w-[20px] h-5 px-1.5 rounded border border-ink-600 bg-ink-800 text-[11px] text-fog-300 font-sans">{children}</kbd>
)

/** The mark is a frame with a single cut through it. */
export function Logo({ size = 24, label = true }: { size?: number; label?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 font-semibold text-[16px] tracking-tight text-fog-100">
      <span className="relative grid place-items-center rounded-[7px] bg-accent-500" style={{ width: size, height: size }}>
        <span className="rounded-full bg-white" style={{ width: Math.max(2, size * 0.12), height: size * 0.6 }} />
      </span>
      {label && 'Cutline'}
    </span>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; id: string }) {
  return (
    <div role="tablist" className="flex gap-1 px-2 border-b border-ink-700">
      {tabs.map(t => (
        <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          className={clsx('relative px-2.5 h-10 text-[13px] font-medium whitespace-nowrap transition-colors', value === t.id ? 'text-fog-100' : 'text-fog-400 hover:text-fog-200')}>
          {t.label}
          {value === t.id && <span className="absolute left-2 right-2 -bottom-px h-[2px] rounded-full bg-accent-400" />}
        </button>
      ))}
    </div>
  )
}

/** Small segmented control used for filters and option pickers. */
export function Segmented<T extends string | boolean>({ options, value, onChange, size = 'md', label }: { options: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; size?: 'sm' | 'md'; label?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg border border-ink-700 bg-ink-850 p-0.5">
      {options.map(o => (
        <button key={String(o.id)} role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className={clsx('rounded-md font-medium whitespace-nowrap transition-colors', size === 'sm' ? 'h-7 px-2.5 text-[12.5px]' : 'h-8 px-3 text-[13px]',
            value === o.id ? 'bg-ink-700 text-fog-100 shadow-sm' : 'text-fog-400 hover:text-fog-200')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export const Pill = ({ tone = 'neutral', children }: { tone?: 'agent' | 'user' | 'ok' | 'neutral'; children: ReactNode }) => (
  <span className={clsx('inline-flex items-center gap-1 rounded-md px-1.5 py-px text-[11px] font-medium',
    tone === 'agent' && 'bg-accent-400/15 text-accent-300', tone === 'user' && 'bg-sky-400/15 text-sky-300',
    tone === 'ok' && 'bg-jade-400/15 text-jade-400', tone === 'neutral' && 'bg-ink-700 text-fog-300')}>{children}</span>
)

/** Kept for existing imports: pages now appear without a transition. */
export const pageMotion = { initial: false as const, animate: {}, exit: {} }

/** Accessible dialog: Escape and backdrop click close it. */
export function Modal({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [open, onClose])
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 grid place-items-start md:place-items-center p-4 pt-[12vh] md:pt-4 bg-black/60" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: .15 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
          <motion.div role="dialog" aria-modal="true" aria-label={label} initial={{ opacity: 0, scale: .98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: .98 }} transition={{ duration: .15 }}
            className="w-full max-w-[560px] max-h-[86vh] overflow-y-auto mx-auto rounded-xl border border-ink-600 bg-ink-850 shadow-lift">
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
