'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'

// Browser-side helpers for calling our own /api routes. The session cookie is sent automatically (same origin).

export type ApiFailure = { status: number; code: string; message: string; details?: unknown }

export async function api<T = unknown>(path: string, init: { method?: string; json?: unknown; form?: FormData } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.json !== undefined || init.form ? 'POST' : 'GET'),
    headers: init.json !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
    cache: 'no-store',
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = data?.error ?? {}
    throw { status: res.status, code: err.code ?? 'error', message: err.message ?? `Request failed (${res.status})`, details: err.details } as ApiFailure
  }
  return data as T
}

export const errorText = (e: unknown) => {
  const failure = e as ApiFailure
  if (!failure?.message) return 'Something went wrong'
  // Keep POA's validation details visible so the user can correct the actual rejected fields.
  if (failure.code === 'poa_rejected' && failure.details) {
    const details = typeof failure.details === 'string' ? failure.details : JSON.stringify(failure.details)
    if (details && details !== '{}' && details !== '[]') return `${failure.message}: ${details}`
  }
  return failure.message
}

/** Field errors from a 400 validation_failed response, e.g. { pan: ['PAN looks like …'] }. */
export const fieldErrors = (e: unknown): Record<string, string[]> =>
  (e as ApiFailure)?.code === 'validation_failed' ? ((e as ApiFailure).details as Record<string, string[]>) ?? {} : {}

export type Me = {
  id: string
  phone: string
  onboarding_stage: 'PHONE_VERIFIED' | 'KYC_STARTED' | 'KYC_SUBMITTED' | 'KYC_VERIFIED' | 'READY'
  kyc_status: string
  kyc_readiness_code: string | null
  pan: string | null
  name: string | null
  date_of_birth: string | null
  email: string | null
  has_bank_account: boolean
  lookup_offer: 'fetched' | 'skipped' | null
  has_about: boolean
  can_invest: boolean
}

/** The logged-in user. `required` sends logged-out visitors to /login. */
export function useMe({ required = true } = {}) {
  const router = useRouter()
  const [me, setMe] = useState<Me | null>(null)
  const [loading, setLoading] = useState(true)
  const load = useCallback(() => api<{ user: Me }>('/api/me').then(
    (data) => { setMe(data.user); setLoading(false) },
    (e) => { setMe(null); setLoading(false); if (required && (e as ApiFailure).status === 401) router.replace('/login') },
  ), [required, router])
  useEffect(() => {
    let alive = true
    api<{ user: Me }>('/api/me').then(
      (data) => { if (alive) { setMe(data.user); setLoading(false) } },
      (e) => { if (!alive) return; setMe(null); setLoading(false); if (required && (e as ApiFailure).status === 401) router.replace('/login') },
    )
    return () => { alive = false }
  }, [required, router])
  return { me, loading, reload: load }
}

/**
 * Sends the user elsewhere when `where` returns a path. It reads the user afresh each time the page is shown: with
 * cacheComponents, a page visited before comes back with its old `useMe` data, which may be out of date.
 */
export function useRedirect(where: (me: Me) => string | null) {
  const router = useRouter()
  const whereRef = useRef(where)
  useEffect(() => { whereRef.current = where })
  useEffect(() => {
    let alive = true
    api<{ user: Me }>('/api/me').then((d) => {
      const to = alive ? whereRef.current(d.user) : null
      if (to) router.replace(to)
    }, () => { /* useMe handles signed-out users */ })
    return () => { alive = false }
  }, [router])
}

/** Where to send the user when they tap Invest / continue onboarding, from their stage + KYC status. */
export function onboardingPath(me: Me): string {
  switch (me.onboarding_stage) {
    // Sign-up order: PAN (/kyc) → KYC check (/kyc/checking) → bank account (/bank) → About you (/about) → KYC form if
    // needed (/kyc/form) → nominee (/onboarding).
    case 'PHONE_VERIFIED': return '/kyc'
    case 'KYC_STARTED':
      if (me.kyc_status === 'NOT_STARTED') return '/kyc' // PAN, name or date of birth didn't match: fix them first
      if (me.kyc_status !== 'NOT_COMPLIANT' && me.kyc_status !== 'FORM_IN_PROGRESS') return '/kyc/checking'
      return !me.has_bank_account ? '/bank' : !me.has_about ? '/about' : '/kyc/form'
    case 'KYC_SUBMITTED': return '/kyc/pending'
    case 'KYC_VERIFIED': return !me.has_bank_account ? '/bank' : !me.has_about ? '/about' : '/onboarding'
    default: return '/funds'
  }
}

/** Calls `fn` every `ms` until it returns true (done) or the component unmounts. */
export function usePolling(fn: () => Promise<boolean>, ms: number, active: boolean) {
  const fnRef = useRef(fn)
  useEffect(() => { fnRef.current = fn })
  useEffect(() => {
    if (!active) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      let done = false
      try { done = await fnRef.current() } catch { /* keep polling; the screen shows the error */ }
      if (!stopped && !done) timer = setTimeout(tick, ms)
    }
    tick()
    return () => { stopped = true; clearTimeout(timer) }
  }, [ms, active])
}

const noSubscribe = () => () => {}
/** A value only the browser has (sessionStorage, the URL). `null` during server rendering, so hydration matches. */
export function useBrowserValue(read: () => string | null): string | null {
  return useSyncExternalStore(noSubscribe, read, () => null)
}

/** A fund as listed on /funds (from surplo's amfi_data). */
export type FundCard = {
  isin: string; name: string; fund_house: string | null; plan: string; option: 'Growth' | 'IDCW'; active: boolean
  lumpsum: boolean; min_investment: number | null; min_additional: number | null; max_investment: number | null; sip: boolean
}

export const pct = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`

export const inr = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined ? '—' : `${n < 0 ? '-' : ''}₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits })}`

/** A lumpsum order as GET /api/orders/[id] returns it (src/lib/purchases.ts → purchaseView). `step` decides the screen. */
export type OrderStep = 'checking' | 'confirm' | 'finishing' | 'link' | 'pay' | 'collect' | 'due' | 'debit' | 'processing' | 'done' | 'failed' | 'cancelled'
export type Order = {
  id: string; old_id: number | null; step: OrderStep; state: string; isin: string
  fund: { name: string; fund_house: string | null }
  amount: number; created_at: string | null; scheduled_on: string | null; traded_on: string | null; plan: string | null
  units: number | null; nav: number | null; invested: number | null; folio_number: string | null
  failure: { code: string | null; message: string } | null
  payment: { id: string; status: string; type: string | null; uri: string | null; vpa: string | null; amount: number | null } | null
  sandbox: boolean; pays_from?: string | null
}

/** Short status for badges, and its colour. */
export const ORDER_LABEL: Record<OrderStep, { label: string; tone: '' | 'positive' | 'warning' | 'danger' }> = {
  checking: { label: 'Being checked', tone: '' },
  confirm: { label: 'Confirm & pay', tone: 'warning' },
  finishing: { label: 'Confirm & pay', tone: 'warning' },
  link: { label: 'Getting payment link', tone: '' },
  pay: { label: 'Payment due', tone: 'warning' },
  collect: { label: 'Approve in UPI app', tone: 'warning' },
  due: { label: 'Awaiting mandate debit', tone: 'warning' },
  debit: { label: 'Debiting mandate', tone: '' },
  processing: { label: 'Paid · processing', tone: '' },
  done: { label: 'Units allotted', tone: 'positive' },
  failed: { label: 'Failed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: '' },
}

/** A UPI Autopay mandate as /api/mandates returns it (src/lib/sips.ts → mandateView). */
export type Mandate = {
  id: number; status: string; type: string; limit: number; umrn: string | null; bank: string | null
  valid_from: string | null; valid_to: string | null; created_at: string | null; approved_at: string | null
  rejected_reason: string | null; sandbox: boolean
}

/** One SIP instalment: a purchase FinPrim makes for the plan, paid by a debit from the mandate. */
export type SipInstalment = {
  id: string; old_id: number | null; step: OrderStep; state: string; amount: number; scheduled_on: string | null
  traded_on: string | null; units: number | null; nav: number | null
  failure: { code: string | null; message: string } | null
  payment: { id: string; status: string } | null
  can_pay: boolean
}

/** A SIP as /api/sips returns it (src/lib/sips.ts → sipView). `step` decides the screen. */
export type SipStep = 'checking' | 'confirm' | 'starting' | 'active' | 'completed' | 'failed' | 'cancelled'
export type Sip = {
  id: string; step: SipStep; state: string; isin: string; fund: { name: string; fund_house: string | null }
  amount: number; frequency: string; installment_day: number | null; number_of_installments: number | null
  remaining_installments: number | null; start_date: string | null; end_date: string | null
  next_installment_date: string | null; previous_installment_date: string | null
  created_at: string | null; activated_at: string | null; cancelled_at: string | null
  failure: string | null; mandate: Mandate | null; instalments: SipInstalment[]; problems: string[]; sandbox: boolean
}

export const SIP_LABEL: Record<SipStep, { label: string; tone: '' | 'positive' | 'warning' | 'danger' }> = {
  checking: { label: 'Being checked', tone: '' },
  confirm: { label: 'Confirm with OTP', tone: 'warning' },
  starting: { label: 'Starting', tone: '' },
  active: { label: 'Active', tone: 'positive' },
  completed: { label: 'Completed', tone: '' },
  failed: { label: 'Failed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: '' },
}

type Fund = { name: string; fund_house: string | null }

/** One fund in one folio, as FinPrim reports it (src/lib/holdings.ts). `redeemable_*` is what can be sold today. */
export type Holding = {
  isin: string; folio_number: string; units: number; redeemable_units: number; value: number | null; redeemable_amount: number
  invested: number | null; gain: number | null; gain_percent: number | null; nav: number | null; nav_date: string | null; as_on: string | null
}
export type Holdings = {
  totals: { value: number | null; invested: number | null; gain: number | null; gain_percent: number | null }
  holdings: (Holding & { fund: Fund })[]
  processing: { order_id: string; isin: string; fund: Fund; amount: number; state: string; sip_id: string | null; scheduled_on: string | null }[]
}

/** A redemption or SWP instalment (src/lib/redemptions.ts → redemptionRow). `step` decides the screen. */
export type RedemptionStep = 'checking' | 'confirm' | 'due' | 'processing' | 'done' | 'failed' | 'cancelled'
export type Redemption = {
  id: string; old_id: number | null; step: RedemptionStep; state: string; isin: string; fund: Fund; folio_number: string | null
  amount: number | null; units: number | null; all: boolean; swp_id: string | null
  created_at: string | null; scheduled_on: string | null; traded_on: string | null
  redeemed_amount: number | null; redeemed_units: number | null; nav: number | null
  failure: { code: string | null; message: string } | null; pays_to?: string | null
}
export const REDEMPTION_LABEL: Record<RedemptionStep, { label: string; tone: '' | 'positive' | 'warning' | 'danger' }> = {
  checking: { label: 'Being checked', tone: '' },
  confirm: { label: 'Confirm with OTP', tone: 'warning' },
  due: { label: 'Scheduled', tone: '' },
  processing: { label: 'With the fund house', tone: '' },
  done: { label: 'Redeemed', tone: 'positive' },
  failed: { label: 'Failed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: '' },
}
/** What was asked for: "₹1,000", "10.5 units" or "All units". */
export const redemptionAsk = (r: Redemption) => (r.all ? 'All units' : r.amount !== null ? inr(r.amount) : `${r.units} units`)

/** An SWP (src/lib/swps.ts → swpView). Same steps as a SIP, so SIP_LABEL gives its badge. */
export type Swp = {
  id: string; step: SipStep; state: string; isin: string; fund: Fund; folio_number: string | null
  amount: number; frequency: string; installment_day: number | null; number_of_installments: number | null; remaining_installments: number | null
  start_date: string | null; end_date: string | null; next_installment_date: string | null; previous_installment_date: string | null
  created_at: string | null; activated_at: string | null; cancelled_at: string | null; failure: string | null
  pays_to?: string | null; instalments?: Redemption[]
}

export const FREQUENCY_LABEL: Record<string, string> = { monthly: 'Monthly', daily: 'Daily (business days)', calendar_day_daily: 'Daily (every day)' }

export const fmtDateTime = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'

/** The fixed login code while the test login switch is on (GET /api/auth/test-login), else null. */
export function useTestLoginCode(): string | null {
  const [code, setCode] = useState<string | null>(null)
  useEffect(() => { api<{ code: string | null }>('/api/auth/test-login').then((d) => setCode(d.code), () => {}) }, [])
  return code
}

// ── "Fetch my details" (GET /api/lookups, src/lib/lookups.ts) ─────────────────────────────────────────────────────
export type LookupStatus = { status: 'pending' | 'successful' | 'failed'; fields_found: string[] } | null
export type LookupPrefill = {
  kyc?: { pan: string | null; name: string | null; date_of_birth: string | null; email: string | null }
  details?: { gender: string | null; occupation: string | null; income_slab: string | null; email: string | null }
  address?: { line1: string; line2: string; line3: string; postal_code: string | null }
  bank?: { account_number: string | null; ifsc_code: string | null; account_type: string | null; account_holder_name: string | null }
}
export type Lookups = { offer: 'fetched' | 'skipped' | null; customer: LookupStatus; bank: LookupStatus; needs_name: boolean; prefill: LookupPrefill }

/** The fetched details for pre-filling a screen; null until loaded ({} prefill when nothing was fetched). */
export function useLookupPrefill(): LookupPrefill | null {
  const [prefill, setPrefill] = useState<LookupPrefill | null>(null)
  useEffect(() => { api<Lookups>('/api/lookups').then((d) => setPrefill(d.prefill), () => setPrefill({})) }, [])
  return prefill
}
