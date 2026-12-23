'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useId, type ReactNode } from 'react'
import { onboardingPath, useMe, type Me } from '@/lib/client'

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

// The onboarding flow in order. Every screen on this list gets Previous / Next buttons at the bottom, but only the
// screens this user needs are on it (`needed`): a user whose KYC is already done never sees the KYC form, KYC pending
// or the checking screen, so the flow stays as short as possible. PAN details stays, read-only once KYC is verified. A step opened
// too early says what comes first (DoFirst) instead of jumping to another page.
type Step = { href: string; label: string; needed?: (me: Me) => boolean }
export const FLOW: Step[] = [
  { href: '/funds', label: 'Funds' },
  { href: '/kyc', label: 'PAN details' },
  { href: '/kyc/checking', label: 'KYC check', needed: (me) => me.kyc_status === 'CHECKING' || me.kyc_status === 'BLOCKED' },
  { href: '/bank', label: 'Bank account' },
  { href: '/about', label: 'About you' },
  { href: '/kyc/form', label: 'KYC form', needed: (me) => me.kyc_status === 'NOT_COMPLIANT' || me.kyc_status === 'FORM_IN_PROGRESS' },
  { href: '/kyc/pending', label: 'KYC pending', needed: (me) => me.kyc_status === 'SUBMITTED' },
  { href: '/onboarding', label: 'Nominee' },
  { href: '/profile', label: 'Profile' },
]
// Opening one of these when it doesn't apply (e.g. the KYC form after KYC came back done) goes to the user's real next
// screen instead of showing an error. The others already send the user on themselves.
const REDIRECT_IF_NOT_NEEDED = ['/kyc/form', '/kyc/pending']

/** Previous / Next buttons for the current step of FLOW (renders nothing on other pages). */
export function StepNav() {
  const path = usePathname()
  const router = useRouter()
  const { me } = useMe({ required: false })
  const steps = FLOW.filter((s) => !s.needed || (me ? s.needed(me) : false))
  const here = FLOW.find((s) => s.href === path)
  const skip = Boolean(me && here?.needed && !here.needed(me) && REDIRECT_IF_NOT_NEEDED.includes(path))
  useEffect(() => { if (skip && me) router.replace(onboardingPath(me)) }, [skip, me, router])
  const i = steps.findIndex((s) => s.href === path)
  if (i === -1 || !me) return null
  const prev = steps[i - 1]
  const next = steps[i + 1]
  return (
    <nav className="step-nav" aria-label={`Step ${i + 1} of ${steps.length}`}>
      {prev ? <Link className="btn" href={prev.href}>← {prev.label}</Link> : <span />}
      <span className="dim small step-count">{i + 1} / {steps.length}</span>
      {next ? <Link className="btn" href={next.href}>{next.label} →</Link> : <span />}
    </nav>
  )
}

/** A sign-up step opened before the one it needs: says so, with a button to that step. */
export function DoFirst({ title, back, text, href, label }: { title: string; back: string; text: string; href: string; label: string }) {
  return (
    <Screen back={back} title={title}>
      <div className="center"><h2>One step first</h2><p className="dim">{text}</p></div>
      <Link className="btn primary" href={href}>{label}</Link>
    </Screen>
  )
}

export function AppNav() {
  const path = usePathname()
  const items = [
    { href: '/funds', label: 'Funds' },
    { href: '/holdings', label: 'Holdings' },
    { href: '/orders', label: 'Orders' },
    { href: '/sips', label: 'SIPs' },
    { href: '/mandates', label: 'Mandates' },
    { href: '/profile', label: 'Profile' },
    { href: '/admin', label: 'Admin' },
    { href: '/knowledge', label: 'Knowledge' },
  ]
  return (
    <nav className="app-nav" aria-label="Main">
      <div className="inner">
        <Link href="/funds" className="brand">MF Invest</Link>
        {items.map((i) => (i.href === '/admin' || i.href === '/knowledge'
          // A plain link, not <Link>: Next preloads every <Link> on screen, and on the deployed site /admin answers a
          // signed-out preload with a redirect to the sign-in page (src/proxy.ts). A full page load keeps that simple.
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

/** Top of a sign-up screen that "Fetch my details" (consent boxes on /login) filled in: the user checks and edits. */
export function FetchedNote({ what }: { what: string }) {
  return (
    <Note>
      We filled in {what} from the records found for your mobile number (Cybrilla&apos;s lookup, which you agreed to at
      login). Check {what === 'your bank account' ? 'it' : 'them'} and change anything that&apos;s wrong. Fields marked
      &ldquo;Fetched for you&rdquo; came from there.
    </Note>
  )
}

/** Signs out of Admin / Knowledge (deployed site only; development has no sign-in). */
export function ConsoleSignOut() {
  if (process.env.NODE_ENV !== 'production') return null
  const signOut = async () => {
    await fetch('/api/admin/login', { method: 'DELETE' }).catch(() => {})
    // A full page load on purpose: the proxy has to see that the cookie is gone.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = '/admin/login'
  }
  return <button type="button" className="btn small" onClick={signOut}>Sign out</button>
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

export function ChoiceChips({ label, options, value, onChange, error, hint, columns = 2, wrap }: {
  label: string; options: Option[]; value: string | undefined; onChange: (v: string) => void; error?: string; hint?: string; columns?: number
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
      {hint && !error && <span className="dim small">{hint}</span>}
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
