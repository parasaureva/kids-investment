import { appDb } from './db'
import { fp } from './finprim'
import { ApiError } from './http'
import { amountProblem } from './amount'
import { recordConsent } from './consents'
import { sendOtp, verifyOtp } from './otp'
import { resourceByKey } from './fp/catalog'
import { objectsIn, saveObjects } from './fp/store'
import { getSchemePlan } from './fp/schemes'
import { thresholdsFor, type Threshold } from './fp/limits'
import { holdingsOf, invalid, maxOf, rupees, sellableHolding } from './holdings'
import { FAILURE, fundNames, ipFor, setupOf, type Row } from './purchases'

// Phase 4: redemption (selling units) on FinPrim's cybrillapoa (ONDC) gateway
// (https://fintechprimitives.com/docs/api/cybrillapoa/#mf-redemptions,
//  https://docs.fintechprimitives.com/mf-transactions/onetime-redemptions/):
//   1. POST  /v2/mf_redemptions {scheme, folio_number, amount | units | neither = everything} → under_review; FinPrim
//      reviews it in the background → pending (or failed)
//   2. OTP to the investor's own mobile (SEBI two-factor consent), then
//      PATCH /v2/mf_redemptions {id, state: confirmed, consent}   (one request, unlike a purchase)
//   3. → confirmed → submitted → successful (redeemed_units / _amount / _price) or failed. The fund house pays the
//      folio's bank account: T+1 for debt, T+2 for equity / hybrid, T+5 or 6 for overseas funds of funds.
// Normal redemption only: instant works for three fund houses. The docs give no cancel call for a redemption; one that is
// never confirmed fails by itself at FinPrim's cut-off.
// Saved by src/lib/fp/store.ts with source "app", in poa_app:
//   redemption → fp_redemptions (an SWP's instalments too, with data.plan: src/lib/swps.ts)
//   consent OTP → otp_requests (purpose order_consent)   calls → poa_api_logs   consent text → poa_user_data.consents

type Obj = Record<string, unknown>
export const saveRedemptions = (data: unknown, op: string, user: Row) => saveObjects(resourceByKey('redemptions')!, objectsIn(data), op, user._id, 'app')

const FINAL = ['successful', 'failed', 'cancelled', 'reversed']
const REFRESH_MS = 4000

const FAILED: Record<string, string> = {
  ...FAILURE,
  order_expiry: 'The redemption wasn’t confirmed in time.',
  order_failure_at_gateway: 'The fund house’s gateway couldn’t process the redemption.',
}

// ── Limits ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The fund's limits of one type ("withdrawal" or "swp"), or why it can't be done. A fund closed to new purchases can still be sold. */
export async function sellLimits(isin: string, type: 'withdrawal' | 'swp', notAllowed: string): Promise<{ t: Threshold | null; reason: string | null }> {
  try {
    const plan = await getSchemePlan(isin)
    if (!plan) return { t: null, reason: 'Not available here yet.' }
    const t = thresholdsFor(plan, type).find((x) => type === 'withdrawal' || x.frequency === 'monthly') ?? null
    return { t, reason: t ? null : notAllowed }
  } catch {
    return { t: null, reason: 'We couldn’t check this fund right now. Try again in a little while.' }
  }
}
const withdrawal = (isin: string) => sellLimits(isin, 'withdrawal', 'Redemptions aren’t allowed in this fund.')

/** What the redeem form needs: whether the fund allows it, its limits, and the user's folios of it. */
export async function redemptionLimits(user: Row, isin: string) {
  const [{ t, reason }, holdings] = await Promise.all([withdrawal(isin), holdingsOf(user, isin)])
  const why = reason ?? (holdings.some((h) => h.redeemable_units > 0) ? null : 'You have no units of this fund to sell.')
  return {
    availability: { available: !why, reason: why },
    limits: t ? {
      amount: { min: t.amount_min ?? null, max: maxOf(t.amount_max), multiple: t.amount_multiples ?? null },
      units: { min: t.units_min ?? null, max: maxOf(t.units_max), multiple: t.units_multiples ?? null },
    } : null,
    holdings,
  }
}

/** Units checks: like amountProblem, but units have up to 3–4 decimals, so the multiple is compared with a tolerance. */
function unitsProblem(units: number, t: Threshold): string | null {
  if (t.units_min && units < t.units_min) return `The minimum for this fund is ${t.units_min} units`
  const max = maxOf(t.units_max)
  if (max && units > max) return `The maximum for this fund is ${max} units`
  const m = t.units_multiples
  if (m && Math.abs(units / m - Math.round(units / m)) > 1e-4) return `Units must be in steps of ${m}`
  return null
}

// ── Redemptions ─────────────────────────────────────────────────────────────────────────────────────────────

/** Exactly one of amount, units or all (checked by the route). */
export type RedemptionInput = { isin: string; folio_number: string; amount?: number; units?: number; all?: true }

export async function placeRedemption(user: Row, input: RedemptionInput, ip: string | null): Promise<string> {
  const setup = await setupOf(user)
  const { t, reason } = await withdrawal(input.isin)
  if (!t) throw new ApiError(409, 'fund_unavailable', reason ?? 'Redemptions aren’t allowed in this fund')
  const holding = await sellableHolding(user, input.isin, input.folio_number)

  if (input.amount !== undefined) {
    const problem = amountProblem(input.amount, { min: t.amount_min ?? null, max: maxOf(t.amount_max), multiple: t.amount_multiples ?? null, first_purchase: false })
      ?? (input.amount > holding.redeemable_amount ? `You can redeem up to ${rupees(holding.redeemable_amount)}` : null)
    if (problem) throw invalid('amount', problem)
  } else if (input.units !== undefined) {
    const problem = unitsProblem(input.units, t) ?? (input.units > holding.redeemable_units ? `You can redeem up to ${holding.redeemable_units} units` : null)
    if (problem) throw invalid('units', problem)
  }

  // Everything is already being sold: FinPrim's holdings may still show the units until the registrar processes it.
  const selling = await (await appDb()).collection('fp_redemptions').findOne({
    user_id: user._id, state: { $nin: FINAL }, 'data.scheme': input.isin, 'data.folio_number': input.folio_number, 'data.amount': null, 'data.units': null,
  })
  if (selling) throw new ApiError(409, 'already_redeeming', 'You’re already redeeming everything in this folio')

  const created = await fp<Obj>('POST', '/v2/mf_redemptions', {
    userId: user._id,
    json: {
      mf_investment_account: setup.account, scheme: input.isin, folio_number: input.folio_number,
      ...(input.amount !== undefined ? { amount: input.amount } : {}), ...(input.units !== undefined ? { units: input.units } : {}),
      redemption_mode: 'normal', user_ip: ipFor(ip), gateway: 'ondc',
    },
  })
  await saveRedemptions(created, 'create', user)
  return String(created.id)
}

/** One of the user's own redemptions (the app's copy). */
async function own(user: Row, id: string): Promise<Row> {
  const r = await (await appDb()).collection('fp_redemptions').findOne({ fp_id: id, user_id: user._id })
  if (!r) throw new ApiError(404, 'redemption_not_found', 'Redemption not found')
  return r
}

/** Brings our copy up to date with FinPrim, at most every few seconds unless forced. */
async function refresh(user: Row, id: string, force = false): Promise<Row> {
  const r = await own(user, id)
  if (!force && (FINAL.includes(r.state) || Date.now() - new Date(r.updated_at).getTime() < REFRESH_MS)) return r
  await saveRedemptions(await fp('GET', `/v2/mf_redemptions/${encodeURIComponent(id)}`, { userId: user._id }), 'fetch', user)
  return own(user, id)
}

/** A redemption waiting for the investor's OTP. An SWP's instalments never are: the SWP itself was confirmed. */
async function awaitingConsent(user: Row, id: string) {
  const r = await refresh(user, id, true)
  if (r.state !== 'pending' || r.data?.plan) throw new ApiError(409, 'not_ready_for_consent', 'This redemption isn’t waiting for your confirmation')
  return setupOf(user)
}

export async function sendRedemptionOtp(user: Row, id: string, ip: string | null) {
  const setup = await awaitingConsent(user, id)
  return { ...(await sendOtp(setup.mobile, ip, 'order_consent')), mobile: `XXXXXX${setup.mobile.slice(-4)}` }
}

export async function confirmRedemption(user: Row, id: string, otp: string, ip: string | null) {
  const setup = await awaitingConsent(user, id)
  await verifyOtp(setup.mobile, otp, 'order_consent')
  await recordConsent(user._id, 'order_consent', ip)
  await saveRedemptions(await fp('PATCH', '/v2/mf_redemptions', {
    userId: user._id, json: { id, state: 'confirmed', consent: { email: setup.email, isd_code: '91', mobile: setup.mobile } },
  }), 'confirm', user)
  await refresh(user, id, true)
}

// ── What the screens show ───────────────────────────────────────────────────────────────────────────────────

/** `due` is an SWP instalment FinPrim has made but not sent yet; nothing for the investor to do. */
export type RedemptionStep = 'checking' | 'confirm' | 'due' | 'processing' | 'done' | 'failed' | 'cancelled'
function stepOf(r: Row): RedemptionStep {
  switch (r.state) {
    case 'under_review': return 'checking'
    case 'pending': return r.data?.plan ? 'due' : 'confirm'
    case 'successful': return 'done'
    case 'cancelled': return 'cancelled'
    case 'failed': case 'reversed': return 'failed'
    default: return 'processing' // confirmed, submitted
  }
}

export function redemptionRow(r: Row, fund?: { name: string; fund_house: string | null }) {
  const d = r.data as Obj
  const step = stepOf(r)
  const code = (d.failure_code as string) ?? null
  const amount = (d.amount as number) ?? null
  const units = (d.units as number) ?? null
  return {
    id: r.fp_id as string, old_id: (d.old_id as number) ?? null, step, state: r.state as string,
    isin: d.scheme as string, fund: fund ?? { name: d.scheme as string, fund_house: null }, folio_number: (d.folio_number as string) ?? null,
    /** What was asked for: an amount, units, or everything. */
    amount, units, all: amount === null && units === null, swp_id: (d.plan as string) ?? null,
    created_at: (d.created_at as string) ?? null, scheduled_on: (d.scheduled_on as string) ?? null, traded_on: (d.traded_on as string) ?? null,
    /** What the fund house paid, once successful. */
    redeemed_amount: (d.redeemed_amount as number) ?? null, redeemed_units: (d.redeemed_units as number) ?? null, nav: (d.redeemed_price as number) ?? null,
    failure: step === 'failed' ? { code, message: (code && FAILED[code]) ?? 'The redemption didn’t go through.' } : null,
  }
}

export async function redemptionView(user: Row, id: string) {
  const r = await refresh(user, id)
  const [names, setup] = await Promise.all([fundNames([r.data?.scheme as string]), setupOf(user).catch(() => null)])
  return { ...redemptionRow(r, names.get(r.data?.scheme as string)), pays_to: setup?.bank ?? null }
}

/** The user's redemptions and SWP instalments, newest first (our copies; each page refreshes its own from FinPrim). */
export async function listRedemptions(user: Row) {
  const rows = await (await appDb()).collection('fp_redemptions').find({ user_id: user._id }).sort({ created_at: -1 }).limit(100).toArray()
  const names = await fundNames([...new Set(rows.map((r) => r.data?.scheme as string))])
  return rows.map((r) => redemptionRow(r, names.get(r.data?.scheme as string)))
}
