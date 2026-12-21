'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useId, type ReactNode } from 'react'

// Small building blocks shared by all screens. Styling is in globals.css (CSS variables), so it can be reskinned later.

/**
 * One screen. `wide` = list layouts (funds, profile) that use the full width on big screens;
 * otherwise it's a narrow form column that becomes a centred card on tablets / desktops.
 * `nav` shows the app navigation (bottom tab bar on phones, top bar from tablets up).
 */
export function Screen({ title, back, right, nav, wide, roomy, children }: {
  title?: string; back?: string | true; right?: ReactNode; nav?: boolean; wide?: boolean
  /** A form card with room for two columns on laptops (long forms like investor details). */
  roomy?: boolean; children: ReactNode
}) {
  const router = useRouter()
  return (
    <>
      {nav && <AppNav />}
      <main className={`screen ${wide ? 'wide' : 'narrow'}${roomy ? ' roomy' : ''}${nav ? ' with-nav' : ''}`}>
        {(title || back || right) && (
          <div className="topbar">
            {back && (
              <button className="back" aria-label="Back" onClick={() => (back === true ? router.back() : router.push(back))}>←</button>
            )}
            {title && <span className="title">{title}</span>}
            {right && <span className="right">{right}</span>}
          </div>
        )}
        {children}
        <StepNav />
      </main>
    </>
  )
}

// The onboarding flow in order. Every screen on this list gets Previous / Next buttons at the bottom.
// Screens still apply their own rules (e.g. /bank sends you to /kyc until KYC is verified).
export const FLOW: { href: string; label: string }[] = [
  { href: '/funds', label: 'Funds' },
  { href: '/kyc', label: 'KYC details' },
  { href: '/kyc/checking', label: 'KYC check' },
  { href: '/kyc/form', label: 'KYC form' },
  { href: '/kyc/pending', label: 'KYC pending' },
  { href: '/bank', label: 'Bank account' },
  { href: '/onboarding', label: 'Investor details' },
  { href: '/profile', label: 'Profile' },
]

/** Previous / Next buttons for the current step of FLOW (renders nothing on other pages). */
export function StepNav() {
  const path = usePathname()
  const i = FLOW.findIndex((s) => s.href === path)
  if (i === -1) return null
  const prev = FLOW[i - 1]
  const next = FLOW[i + 1]
  return (
    <nav className="step-nav" aria-label={`Step ${i + 1} of ${FLOW.length}`}>
      {prev ? <Link className="btn" href={prev.href}>← {prev.label}</Link> : <span />}
      <span className="dim small step-count">{i + 1} / {FLOW.length}</span>
      {next ? <Link className="btn" href={next.href}>{next.label} →</Link> : <span />}
    </nav>
  )
}

export function AppNav() {
  const path = usePathname()
  const items = [
    { href: '/funds', label: 'Funds' },
    { href: '/orders', label: 'Orders' },
    { href: '/sips', label: 'SIPs' },
    { href: '/mandates', label: 'Mandates' },
    { href: '/profile', label: 'Profile' },
    { href: '/admin', label: 'Admin' },
  ]
  return (
    <nav className="app-nav" aria-label="Main">
      <div className="inner">
        <Link href="/funds" className="brand">MF Invest</Link>
        {items.map((i) => (i.href === '/admin'
          // A plain link, not <Link>: Next preloads every <Link> on screen, and on the deployed site /admin answers that
          // preload with a password request (src/proxy.ts), so the browser's sign-in box popped up on every page. Now the
          // box appears only when Admin is clicked.
          ? <a key={i.href} href={i.href} className={path.startsWith(i.href) ? 'on' : ''}>{i.label}</a>
          : <Link key={i.href} href={i.href} className={path.startsWith(i.href) ? 'on' : ''}>{i.label}</Link>
        ))}
      </div>
    </nav>
  )
}

export function Button({ children, primary, loading, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; loading?: boolean }) {
  return (
    <button {...props} className={`btn${primary ? ' primary' : ''} ${props.className ?? ''}`} disabled={props.disabled || loading}>
      {loading ? 'Please wait…' : children}
    </button>
  )
}

export function TextField({ label, error, hint, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) {
  const autoId = useId()
  const id = props.id ?? props.name ?? autoId
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" aria-invalid={Boolean(error)} {...props} />
      {hint && !error && <span className="dim small">{hint}</span>}
      {error && <span className="error">{error}</span>}
    </div>
  )
}

export type Option = { value: string; label: string }

export function ChoiceChips({ label, options, value, onChange, error, columns = 2, wrap }: {
  label: string; options: Option[]; value: string | undefined; onChange: (v: string) => void; error?: string; columns?: number
  /** Chips size to their text and wrap onto new lines (for long or many options). */
  wrap?: boolean
}) {
  return (
    <div className="field">
      {label && <label>{label}</label>}
      <div className={`chips${wrap ? ' wrap' : ''}`} style={wrap ? undefined : { gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
        {options.map((o) => (
          <button type="button" key={o.value} className={`chip${value === o.value ? ' on' : ''}`} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
      {error && <span className="error">{error}</span>}
    </div>
  )
}

/** A dropdown. `placeholder` is the empty first choice (left out when there is none). */
export function SelectField({ label, options, value, onChange, error, hint, placeholder = 'Choose…', id }: {
  label: string; options: Option[]; value: string | undefined; onChange: (v: string) => void; error?: string; hint?: string
  placeholder?: string | null; id?: string
}) {
  const autoId = useId()
  const fieldId = id ?? autoId
  return (
    <div className="field">
      <label htmlFor={fieldId}>{label}</label>
      <select id={fieldId} className="input" value={value ?? ''} aria-invalid={Boolean(error)} onChange={(e) => onChange(e.target.value)}>
        {placeholder !== null && <option value="" disabled>{placeholder}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {hint && !error && <span className="dim small">{hint}</span>}
      {error && <span className="error">{error}</span>}
    </div>
  )
}

export function Note({ kind = 'info', children }: { kind?: 'info' | 'error' | 'success' | 'warning'; children: ReactNode }) {
  return <div className={`note ${kind}`}>{children}</div>
}

export function Spinner() {
  return <div className="spinner" aria-label="Loading" />
}

export function Loading() {
  return <main className="screen narrow"><div className="center"><Spinner /></div></main>
}

export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  )
}

export function Steps({ total, current }: { total: number; current: number }) {
  return <div className="steps">{Array.from({ length: total }, (_, i) => <span key={i} className={i < current ? 'on' : ''} />)}</div>
}
