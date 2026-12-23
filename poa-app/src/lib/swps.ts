import { appDb } from './db'
import { fp } from './finprim'
import { ApiError } from './http'
import { amountProblem } from './amount'
import { recordConsent } from './consents'
import { sendOtp, verifyOtp } from './otp'
import { resourceByKey } from './fp/catalog'
import { objectsIn, saveObjects } from './fp/store'
import { holdingsOf, invalid, maxOf, rupees, sellableHolding } from './holdings'
import { fundNames, ipFor, setupOf, type Row } from './purchases'
import { redemptionRow, saveRedemptions, sellLimits } from './redemptions'

// Phase 4: SWP (a fixed amount paid out every month) = a FinPrim "redemption plan" on the cybrillapoa (ONDC) gateway
// (https://fintechprimitives.com/docs/api/cybrillapoa/#mf-redemption-plans,
//  https://docs.fintechprimitives.com/mf-transactions/recurring-redemptions/):
//   1. POST  /v2/mf_redemption_plans {…, frequency: monthly, systematic: true, gateway: ondc} → created; FinPrim reviews
//      it in the background → review_completed (or failed). Monthly is the only frequency on this gateway.
//   2. OTP to the investor's own mobile, then PATCH /v2/mf_redemption_plans {id, state: confirmed, consent}
//      → confirmed → submitted → active
//   3. Each month FinPrim makes a redemption by itself (GET /v2/mf_redemptions?plan=…) and the fund house pays the folio's
//      bank account. No mandate is needed: the money goes out, not in.
//   4. Skip: POST /v2/mf_redemption_plans/:id/skip_instructions {from, to}   Cancel: POST /v2/mf_redemption_plans/:id/cancel
// Saved by src/lib/fp/store.ts with source "app", in poa_app:
//   SWP → fp_redemption_plans   instalment → fp_redemptions (data.plan)   consent OTP → otp_requests (purpose order_consent)
//   calls → poa_api_logs   consent text → poa_user_data.consents

type Obj = Record<string, unknown>
const save = (data: unknown, op: string, user: Row) => saveObjects(resourceByKey('redemption-plans')!, objectsIn(data), op, user._id, 'app')

const ENDED = ['cancelled', 'completed', 'failed']
const REFRESH_MS = 4000
const SKIP_NOTICE_DAYS = 2 // FinPrim needs a skip at least 2 calendar days before it starts

const limitsOf = (isin: string) => sellLimits(isin, 'swp', 'SWPs aren’t allowed in this fund.')

/** What the SWP form needs: whether the fund allows it, its limits, and the user's folios of it. */
export async function swpLimits(user: Row, isin: string) {
  const [{ t, reason }, holdings] = await Promise.all([limitsOf(isin), holdingsOf(user, isin)])
  const why = reason ?? (holdings.some((h) => h.redeemable_units > 0) ? null : 'You have no units of this fund to withdraw from.')
  return {
    availability: { available: !why, reason: why },
    limits: t ? {
      frequency: 'monthly' as const, min: t.amount_min ?? null, max: maxOf(t.amount_max), multiple: t.amount_multiples ?? null,
      installments_min: t.installments_min ?? 1, dates: t.dates ?? [],
    } : null,
    holdings,
  }
}

export type SwpInput = { isin: string; folio_number: string; amount: number; installment_day: number; number_of_installments: number }

export async function createSwp(user: Row, input: SwpInput, ip: string | null): Promise<string> {
  const setup = await setupOf(user)
  const { t, reason } = await limitsOf(input.isin)
  if (!t) throw new ApiError(409, 'fund_unavailable', reason ?? 'SWPs aren’t allowed in this fund')
  const holding = await sellableHolding(user, input.isin, input.folio_number)

  const problem = amountProblem(input.amount, { min: t.amount_min ?? null, max: maxOf(t.amount_max), multiple: t.amount_multiples ?? null, first_purchase: false })
    ?? (input.amount > holding.redeemable_amount ? `You can withdraw up to ${rupees(holding.redeemable_amount)}` : null)
  if (problem) throw invalid('amount', problem)
  if (t.dates?.length && !t.dates.includes(input.installment_day)) throw invalid('installment_day', 'This fund doesn’t pay out on that day')
  const least = t.installments_min ?? 1
  if (input.number_of_installments < least) throw invalid('number_of_installments', `At least ${least} instalments for this fund`)

  const created = await fp<Obj>('POST', '/v2/mf_redemption_plans', {
    userId: user._id,
    json: {
      mf_investment_account: setup.account, scheme: input.isin, folio_number: input.folio_number, amount: input.amount,
      frequency: 'monthly', installment_day: input.installment_day, number_of_installments: input.number_of_installments,
      systematic: true, user_ip: ipFor(ip), gateway: 'ondc',
    },
  })
  await save(created, 'create', user)
  return String(created.id)
}

async function own(user: Row, id: string): Promise<Row> {
  const p = await (await appDb()).collection('fp_redemption_plans').findOne({ fp_id: id, user_id: user._id })
  if (!p) throw new ApiError(404, 'swp_not_found', 'SWP not found')
  return p
}

/** Brings the SWP and its instalments up to date with FinPrim, at most every few seconds unless forced. */
async function refresh(user: Row, id: string, force = false): Promise<Row> {
  const plan = await own(user, id)
  if (!force && Date.now() - new Date(plan.updated_at).getTime() < REFRESH_MS) return plan
  await save(await fp('GET', `/v2/mf_redemption_plans/${encodeURIComponent(id)}`, { userId: user._id }), 'fetch', user)
  await saveRedemptions(await fp('GET', '/v2/mf_redemptions', { userId: user._id, query: { plan: id } }), 'fetch-plan-instalments', user)
  return own(user, id)
}

async function awaitingConsent(user: Row, id: string) {
  const plan = await refresh(user, id, true)
  if (plan.state !== 'review_completed') throw new ApiError(409, 'not_ready_for_consent', 'This SWP isn’t waiting for your confirmation')
  return setupOf(user)
}

export async function sendSwpOtp(user: Row, id: string, ip: string | null) {
  const setup = await awaitingConsent(user, id)
  return { ...(await sendOtp(setup.mobile, ip, 'order_consent')), mobile: `XXXXXX${setup.mobile.slice(-4)}` }
}

export async function confirmSwp(user: Row, id: string, otp: string, ip: string | null) {
  const setup = await awaitingConsent(user, id)
  await verifyOtp(setup.mobile, otp, 'order_consent')
  await recordConsent(user._id, 'order_consent', ip)
  await save(await fp('PATCH', '/v2/mf_redemption_plans', {
    userId: user._id, json: { id, state: 'confirmed', consent: { email: setup.email, isd_code: '91', mobile: setup.mobile } },
  }), 'confirm', user)
  await refresh(user, id, true)
}

/** Stops the SWP. FinPrim may take a few seconds to show it as cancelled, as it does for SIPs. */
export async function cancelSwp(user: Row, id: string) {
  const plan = await refresh(user, id, true)
  if (ENDED.includes(plan.state)) throw new ApiError(409, 'cannot_cancel', `This SWP is already ${plan.state}`)
  await save(await fp('POST', `/v2/mf_redemption_plans/${encodeURIComponent(id)}/cancel`, { userId: user._id }), 'cancel', user)
  await refresh(user, id, true)
}

/** Skips the instalments between two dates (yyyy-mm-dd). */
export async function skipSwp(user: Row, id: string, from: string, to: string) {
  const plan = await refresh(user, id, true)
  if (plan.state !== 'active') throw new ApiError(409, 'not_active', 'Only an active SWP can skip instalments')
  const earliest = new Date(Date.now() + SKIP_NOTICE_DAYS * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  if (from < earliest) throw invalid('from', `Skipping needs ${SKIP_NOTICE_DAYS} days’ notice: start on ${earliest} or later`)
  await fp('POST', `/v2/mf_redemption_plans/${encodeURIComponent(id)}/skip_instructions`, { userId: user._id, json: { from, to } })
  await refresh(user, id, true)
}

// ── What the screens show ───────────────────────────────────────────────────────────────────────────────────

export type SwpStep = 'checking' | 'confirm' | 'starting' | 'active' | 'completed' | 'failed' | 'cancelled'
const STEP: Record<string, SwpStep> = {
  created: 'checking', under_review: 'checking', review_completed: 'confirm', confirmed: 'starting', submitted: 'starting',
  active: 'active', completed: 'completed', failed: 'failed', cancelled: 'cancelled',
}

function row(plan: Row, fund?: { name: string; fund_house: string | null }) {
  const d = plan.data as Obj
  return {
    id: plan.fp_id as string, step: STEP[plan.state] ?? 'checking', state: plan.state as string,
    isin: d.scheme as string, fund: fund ?? { name: d.scheme as string, fund_house: null }, folio_number: (d.folio_number as string) ?? null,
    amount: d.amount as number, frequency: d.frequency as string, installment_day: (d.installment_day as number) ?? null,
    number_of_installments: (d.number_of_installments as number) ?? null, remaining_installments: (d.remaining_installments as number) ?? null,
    start_date: (d.start_date as string) ?? null, end_date: (d.end_date as string) ?? null,
    next_installment_date: (d.next_installment_date as string) ?? null, previous_installment_date: (d.previous_installment_date as string) ?? null,
    created_at: (d.created_at as string) ?? null, activated_at: (d.activated_at as string) ?? null, cancelled_at: (d.cancelled_at as string) ?? null,
    failure: plan.state === 'failed' ? (d.reason as string) ?? (d.failure_code as string) ?? 'FinPrim didn’t accept this SWP.' : null,
  }
}

export async function swpView(user: Row, id: string) {
  const plan = await refresh(user, id)
  const isin = plan.data?.scheme as string
  const [names, setup, instalments] = await Promise.all([
    fundNames([isin]), setupOf(user).catch(() => null),
    (await appDb()).collection('fp_redemptions').find({ user_id: user._id, 'data.plan': id }).sort({ 'data.scheduled_on': -1, created_at: -1 }).toArray(),
  ])
  const fund = names.get(isin)
  return { ...row(plan, fund), pays_to: setup?.bank ?? null, instalments: instalments.map((r) => redemptionRow(r, fund)) }
}

/** The user's SWPs, newest first (our copies; each SWP page refreshes its own from FinPrim). */
export async function listSwps(user: Row) {
  const rows = await (await appDb()).collection('fp_redemption_plans').find({ user_id: user._id }).sort({ created_at: -1 }).limit(100).toArray()
  const names = await fundNames([...new Set(rows.map((r) => r.data?.scheme as string))])
  return rows.map((r) => row(r, names.get(r.data?.scheme as string)))
}
