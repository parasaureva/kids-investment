import type { Document } from 'mongodb'
import { appDb } from './db'
import { fp, fpRaw, isFpSandbox } from './finprim'
import { ApiError } from './http'
import { amountProblem } from './amount'
import { recordConsent } from './consents'
import { sendOtp, verifyOtp } from './otp'
import { resourceByKey } from './fp/catalog'
import { objectsIn, saveObjects } from './fp/store'
import { getSchemePlan } from './fp/schemes'
import { thresholdsFor, type SchemePlan } from './fp/limits'
import { kycOfAccount } from './fp/kyc'
import { FAILURE, fundNames, heldFolio, ipFor, paymentFor, setupOf, type Row } from './purchases'

// Phase 3: SIPs on FinPrim's cybrillapoa (ONDC) gateway, paid from a UPI Autopay mandate. The order proved
// in the sandbox (https://fintechprimitives.com/docs/api/cybrillapoa/#mf-purchase-plans):
//   Mandate  1. POST /api/pg/mandates {mandate_type: UPI, bank_account_id, mandate_limit, provider_name: CYBRILLAPOA} → CREATED
//            2. POST /api/pg/payments/emandate/auth {mandate_id} → token_url: the investor approves it in a UPI app
//               (sandbox: POST /api/pg/simulate/mandates/:id {status: APPROVED}, only after step 2) → APPROVED, umrn
//   SIP      3. POST /v2/mf_purchase_plans {…, systematic: true, payment_method: mandate, payment_source: mandate id,
//               gateway: ondc} → created; FinPrim reviews it in the background → review_completed (or failed)
//            4. OTP to the investor's own mobile, then PATCH /v2/mf_purchase_plans {id, state: confirmed, consent}
//               (ONDC refuses consent without state) → confirmed → active
//   Each     5. FinPrim makes a purchase per instalment (GET /v2/mf_purchases?plan=…) and debits it from the mandate
//   instalment  by itself: the payment is created at 6 AM the day before (the bank's pre-debit notice), the debit is
//               sent inside NPCI's hours and retried up to 3 times that day
//               (https://docs.fintechprimitives.com/fp-cybrillapoa-gateway/upi-autopay-debits/). The app does not debit
//               instalments: it reads FinPrim's payments (GET /api/pg/payments?amc_order_ids=…) to show them, and only
//               offers "Pay again" (POST /api/pg/payments/nach {amc_order_ids: [old_id], mandate_id}) once a payment
//               has FAILED, as FinPrim allows.
//               Sandbox: POST /v2/mf_purchases {plan} makes the next instalment now; it skips FinPrim's day-before
//               payment, so the screen can debit it by hand, and payments are simulated.
// Saved by src/lib/fp/store.ts, with source "app", in poa_app:
//   mandate → fp_mandates   plan → fp_purchase_plans   instalment → fp_purchases (data.plan)   debit / mandate approval → fp_payments
//   consent OTP → otp_requests (purpose order_consent)   consent text → consents (type order_consent)   calls → poa_api_logs

type Obj = Record<string, unknown>
type Key = 'mandates' | 'purchase-plans' | 'purchases' | 'payments'
const save = (key: Key, data: unknown, op: string, user: Row) => saveObjects(resourceByKey(key)!, objectsIn(data), op, user._id, 'app')

const REFRESH_MS = 4000
const fresh = (row: Row) => Date.now() - new Date(row.updated_at).getTime() < REFRESH_MS
const sandboxOnly = () => { if (!isFpSandbox()) throw new ApiError(403, 'sandbox_only', 'Only available in the sandbox') }

// ── Mandates (UPI Autopay) ──────────────────────────────────────────────────────────────────────────────────

/** UPI Autopay: ₹1 to ₹1 lakh per debit (FinPrim's limits for mandate_type UPI). */
export const MANDATE_MIN = 1
export const MANDATE_MAX = 100_000
const MANDATE_DONE = ['REJECTED', 'CANCELLED']

async function ownMandate(user: Row, id: string | number): Promise<Row> {
  const m = await (await appDb()).collection('fp_mandates').findOne({ fp_id: String(id), user_id: user._id })
  if (!m) throw new ApiError(404, 'mandate_not_found', 'Mandate not found')
  return m
}

async function refreshMandate(user: Row, id: string | number, force = false): Promise<Row> {
  const m = await ownMandate(user, id)
  if (!force && (fresh(m) || MANDATE_DONE.includes(m.state))) return m
  await save('mandates', await fp('GET', `/api/pg/mandates/${encodeURIComponent(String(id))}`, { userId: user._id }), 'fetch', user)
  return ownMandate(user, id)
}

function mandateView(m: Row, bank: string | null) {
  const d = m.data as Obj
  return {
    id: Number(d.id), status: (d.mandate_status as string) ?? 'CREATED', type: (d.mandate_type as string) ?? 'UPI',
    limit: Number(d.mandate_limit ?? 0), umrn: (d.umrn as string) ?? null, bank,
    valid_from: (d.valid_from as string) ?? null, valid_to: (d.valid_to as string) ?? null,
    created_at: (d.created_at as string) ?? null, approved_at: (d.approved_at as string) ?? null,
    rejected_reason: (d.rejected_reason as string) ?? null, sandbox: isFpSandbox(),
  }
}
export type MandateView = ReturnType<typeof mandateView>

/** The user's mandates on their payout bank account, newest first, brought up to date with FinPrim. */
export async function listMandates(user: Row): Promise<MandateView[]> {
  const setup = await setupOf(user)
  const rows = await (await appDb()).collection('fp_mandates')
    .find({ user_id: user._id, 'data.bank_account_id': setup.bankOldId }).sort({ created_at: -1 }).limit(50).toArray()
  const out: MandateView[] = []
  for (const r of rows) out.push(mandateView(await refreshMandate(user, r.fp_id).catch(() => r), setup.bank))
  return out
}

export async function mandateOf(user: Row, id: string): Promise<MandateView> {
  const setup = await setupOf(user).catch(() => null)
  return mandateView(await refreshMandate(user, id), setup?.bank ?? null)
}

/** A new UPI Autopay mandate on the bank account the folio pays from (other accounts fail: "Unable to get contact information"). */
export async function createMandate(user: Row, limit: number): Promise<string> {
  if (!Number.isInteger(limit) || limit < MANDATE_MIN || limit > MANDATE_MAX) {
    const msg = `The limit must be between ₹${MANDATE_MIN} and ₹${MANDATE_MAX.toLocaleString('en-IN')}`
    throw new ApiError(400, 'validation_failed', msg, { limit: [msg] })
  }
  const setup = await setupOf(user)
  const created = await fp<Obj>('POST', '/api/pg/mandates', {
    userId: user._id, json: { mandate_type: 'UPI', bank_account_id: setup.bankOldId, mandate_limit: limit, provider_name: 'CYBRILLAPOA' },
  })
  await save('mandates', created, 'create', user)
  await refreshMandate(user, String(created.id), true)
  return String(created.id)
}

/** The UPI Autopay approval link (a new one each time, as FinPrim allows while the mandate is CREATED). */
export async function authorizeMandate(user: Row, id: string): Promise<{ url: string }> {
  const m = await refreshMandate(user, id, true)
  if (m.state !== 'CREATED') throw new ApiError(409, 'mandate_not_created', `This mandate is ${String(m.state).toLowerCase()}, so it can’t be approved again`)
  const auth = await fp<Obj>('POST', '/api/pg/payments/emandate/auth', { userId: user._id, json: { mandate_id: Number(id) } })
  await save('payments', { id: auth.id, token_url: auth.token_url, mandate_id: Number(id), payment_type: 'MANDATE_AUTH' }, 'mandate-auth', user)
  return { url: String(auth.token_url ?? '') }
}

/** Sandbox only: approve or reject the mandate, as the investor's UPI app would. FinPrim needs an approval request first. */
export async function simulateMandate(user: Row, id: string, status: 'APPROVED' | 'REJECTED') {
  sandboxOnly()
  await ownMandate(user, id)
  const simulate = () => fp('POST', `/api/pg/simulate/mandates/${encodeURIComponent(id)}`, { userId: user._id, json: { status } })
  try { await simulate() } catch (e) {
    if (!(e instanceof ApiError) || !/auth transaction not found/i.test(e.message)) throw e
    await authorizeMandate(user, id)
    await simulate()
  }
  await refreshMandate(user, id, true)
}

export async function cancelMandate(user: Row, id: string) {
  await ownMandate(user, id)
  const active = await (await appDb()).collection('fp_purchase_plans').countDocuments({
    user_id: user._id, 'data.payment_source': String(id), state: { $in: ['created', 'review_completed', 'confirmed', 'submitted', 'active'] },
  })
  if (active) throw new ApiError(409, 'mandate_in_use', 'A SIP still pays from this mandate. Cancel the SIP first.')
  await save('mandates', await fp('POST', `/api/pg/mandates/${encodeURIComponent(id)}/cancel`, { userId: user._id }), 'cancel', user)
  await refreshMandate(user, id, true)
}

// ── What a fund allows for SIPs ─────────────────────────────────────────────────────────────────────────────

/** Frequencies the ONDC gateway supports, in the order the form shows them. */
export const SIP_FREQUENCIES = ['monthly', 'daily', 'calendar_day_daily'] as const
export type SipFrequency = (typeof SIP_FREQUENCIES)[number]

function sipOptions(plan: SchemePlan) {
  return SIP_FREQUENCIES.flatMap((frequency) => {
    const t = thresholdsFor(plan, 'sip').find((x) => x.frequency === frequency)
    if (!t) return []
    const max = t.amount_max && t.amount_max < 99_999_999 ? t.amount_max : null
    return [{
      frequency, min: t.amount_min ?? null, max, multiple: t.amount_multiples ?? null,
      installments_min: t.installments_min ?? 1, dates: frequency === 'monthly' ? (t.dates ?? []) : [],
    }]
  })
}
export type SipOption = ReturnType<typeof sipOptions>[number]

async function sipPlanOf(isin: string) {
  let plan: SchemePlan | null
  try { plan = await getSchemePlan(isin) } catch {
    return { plan: null, reason: 'We couldn’t check this fund right now. Try again in a little while.' }
  }
  if (!plan) return { plan: null, reason: 'Not available here yet.' }
  if (!plan.active) return { plan: null, reason: 'This fund isn’t accepting orders right now.' }
  if (plan.type && plan.type !== 'regular') return { plan: null, reason: 'Only Regular plans can be bought here.' }
  if (!sipOptions(plan).length) return { plan: null, reason: 'SIPs aren’t allowed in this fund.' }
  return { plan, reason: null }
}

/** What the SIP form needs: whether the fund allows SIPs, its limits per frequency, and the user's approved mandates. */
export async function sipLimits(user: Row, isin: string) {
  const { plan, reason } = await sipPlanOf(isin)
  const mandates = (await listMandates(user)).filter((m) => m.status === 'APPROVED')
  return {
    availability: { available: Boolean(plan), reason },
    options: plan ? sipOptions(plan) : [],
    mandates, mandate_max: MANDATE_MAX, sandbox: isFpSandbox(),
  }
}

// ── SIPs ────────────────────────────────────────────────────────────────────────────────────────────────────

export type SipInput = { isin: string; frequency: SipFrequency; amount: number; installment_day?: number | null; number_of_installments: number; mandate_id: number }

const invalid = (field: string, msg: string) => new ApiError(400, 'validation_failed', msg, { [field]: [msg] })

export async function createSip(user: Row, input: SipInput, ip: string | null): Promise<string> {
  const setup = await setupOf(user)
  const { plan, reason } = await sipPlanOf(input.isin)
  if (!plan) throw new ApiError(409, 'fund_unavailable', reason ?? 'SIPs aren’t allowed in this fund')
  const opt = sipOptions(plan).find((o) => o.frequency === input.frequency)
  if (!opt) throw invalid('frequency', 'This fund doesn’t allow that SIP frequency')
  const problem = amountProblem(input.amount, { min: opt.min, max: opt.max, multiple: opt.multiple, first_purchase: true })
  if (problem) throw invalid('amount', problem)
  if (!Number.isInteger(input.number_of_installments) || input.number_of_installments < opt.installments_min) {
    throw invalid('number_of_installments', `At least ${opt.installments_min} instalments for this fund`)
  }
  let day: number | null = null
  if (input.frequency === 'monthly') {
    day = Number(input.installment_day)
    if (!Number.isInteger(day) || (opt.dates.length ? !opt.dates.includes(day) : day < 1 || day > 28)) throw invalid('installment_day', 'Pick a day between 1 and 28')
  }

  const mandate = await refreshMandate(user, input.mandate_id, true).catch(() => null)
  if (!mandate || mandate.data?.bank_account_id !== setup.bankOldId) throw invalid('mandate_id', 'Choose one of your UPI Autopay mandates')
  if (mandate.state !== 'APPROVED') throw invalid('mandate_id', 'This mandate isn’t approved yet')
  if (Number(mandate.data?.mandate_limit ?? 0) < input.amount) {
    throw invalid('mandate_id', `This mandate allows up to ₹${Number(mandate.data?.mandate_limit).toLocaleString('en-IN')} per debit; set up one with a higher limit`)
  }

  const kyc = await kycOfAccount(setup.account)
  if (!kyc.verified) throw new ApiError(409, 'kyc_not_verified', `Your KYC isn’t verified: ${kyc.message}`)

  const folio = await heldFolio(user, input.isin)
  const created = await fp<Obj>('POST', '/v2/mf_purchase_plans', {
    userId: user._id,
    json: {
      mf_investment_account: setup.account, scheme: input.isin, amount: input.amount, frequency: input.frequency,
      ...(day ? { installment_day: day } : {}), number_of_installments: input.number_of_installments,
      systematic: true, payment_method: 'mandate', payment_source: String(input.mandate_id),
      user_ip: ipFor(ip), gateway: 'ondc', ...(folio ? { folio_number: folio } : {}),
    },
  })
  await save('purchase-plans', created, 'create', user)
  return String(created.id)
}

async function ownSip(user: Row, id: string): Promise<Row> {
  const p = await (await appDb()).collection('fp_purchase_plans').findOne({ fp_id: id, user_id: user._id })
  if (!p) throw new ApiError(404, 'sip_not_found', 'SIP not found')
  return p
}

const instalmentsOf = async (user: Row, id: string) =>
  (await appDb()).collection('fp_purchases').find({ user_id: user._id, 'data.plan': id }).sort({ 'data.scheduled_on': -1, created_at: -1 }).toArray()

const paying = new Set<string>() // instalments being debited right now, so two clicks never debit one twice

/**
 * Whether the investor may debit this instalment themselves. FinPrim debits every instalment by itself, so only once
 * its payment has FAILED (FinPrim's own retries are over) — or, in the sandbox, for an instalment made on the spot that
 * FinPrim's day-before payment never covered.
 */
function canPayByHand(p: Row, pay: Row | null) {
  // Only an instalment still waiting for its money (pending): once FinPrim has it (submitted …) there is nothing to pay.
  if (p.state !== 'pending' || typeof p.data?.old_id !== 'number') return false
  const status = (pay?.data as Obj | undefined)?.status
  return status === 'FAILED' || (!pay && isFpSandbox())
}

/** Brings the SIP, its instalments and FinPrim's debits of them up to date. The app never debits here. */
async function refreshSip(user: Row, id: string, force = false): Promise<{ plan: Row; problems: string[] }> {
  let plan = await ownSip(user, id)
  if (!force && fresh(plan)) return { plan, problems: [] }
  await save('purchase-plans', await fp('GET', `/v2/mf_purchase_plans/${encodeURIComponent(id)}`, { userId: user._id }), 'fetch', user)
  await save('purchases', await fp('GET', '/v2/mf_purchases', { userId: user._id, query: { plan: id } }), 'fetch-plan-instalments', user)
  // The payments FinPrim made for these instalments (it creates them itself, so we only learn of them by asking).
  const oldIds = (await instalmentsOf(user, id)).map((p) => p.data?.old_id).filter((x): x is number => typeof x === 'number')
  const problems: string[] = []
  if (oldIds.length) {
    try {
      const res = await fp<{ payments?: Obj[] }>('GET', '/api/pg/payments', { userId: user._id, query: { amc_order_ids: oldIds.slice(0, 100).join(','), size: '100' } })
      await save('payments', res.payments ?? [], 'fetch-plan-payments', user)
    } catch {
      problems.push('Couldn’t get the latest debit status from FinPrim. Showing the last one we know.')
    }
  }
  plan = await ownSip(user, id)
  return { plan, problems }
}

/** Step 4a: an OTP to the investor's own mobile, once FinPrim has reviewed the SIP. */
export async function sendSipOtp(user: Row, id: string, ip: string | null) {
  const { plan } = await refreshSip(user, id, true)
  if (plan.state !== 'review_completed') throw new ApiError(409, 'not_ready_for_consent', 'This SIP isn’t waiting for your confirmation')
  const setup = await setupOf(user)
  return { ...(await sendOtp(setup.mobile, ip, 'order_consent')), mobile: `XXXXXX${setup.mobile.slice(-4)}` }
}

/** Step 4b: check the OTP, record the consent, confirm the SIP with FinPrim (consent and state in one PATCH on ONDC). */
export async function confirmSip(user: Row, id: string, otp: string, ip: string | null) {
  const { plan } = await refreshSip(user, id, true)
  if (plan.state !== 'review_completed') throw new ApiError(409, 'not_ready_for_consent', 'This SIP isn’t waiting for your confirmation')
  const setup = await setupOf(user)
  await verifyOtp(setup.mobile, otp, 'order_consent')
  await recordConsent(user._id, 'order_consent', ip)
  await save('purchase-plans', await fp('PATCH', '/v2/mf_purchase_plans', {
    userId: user._id, json: { id, state: 'confirmed', consent: { email: setup.email, isd_code: '91', mobile: setup.mobile } },
  }), 'confirm', user)
  await refreshSip(user, id, true)
}

/** FinPrim's reasons for cancelling a SIP (cancellation_code), in the investor's words. */
export const CANCEL_REASONS: Record<string, string> = {
  invest_later: 'I want to invest later',
  amount_not_available: 'I don’t have the money for it right now',
  investment_returns_not_as_expected: 'Returns aren’t what I expected',
  switch_to_other_scheme: 'I want to switch to another fund',
  investment_goal_complete: 'My goal is reached',
  mandate_not_ready: 'My mandate isn’t ready',
  exit_load_not_as_expected: 'The exit load isn’t what I expected',
  fund_manager_changed: 'The fund manager changed',
  customer_support_not_satisfactory: 'Unhappy with the support',
  amc_support_not_satisfactory: 'Unhappy with the fund house’s support',
  custom_reason: 'Another reason',
}

export async function cancelSip(user: Row, id: string, code: string, reason?: string) {
  const { plan } = await refreshSip(user, id, true)
  if (['cancelled', 'completed', 'failed'].includes(plan.state)) throw new ApiError(409, 'cannot_cancel', `This SIP is already ${plan.state}`)
  const json = { id, cancellation_code: code, ...(code === 'custom_reason' ? { cancellation_reason: reason } : {}) }
  // The docs give POST /v2/mf_purchase_plans/cancel {id}; their endpoint index also lists /:id/cancel. Try the first, then the second.
  const first = await fpRaw('POST', '/v2/mf_purchase_plans/cancel', { userId: user._id, json })
  if (first.status >= 200 && first.status < 300) await save('purchase-plans', first.data, 'cancel', user)
  else if ([404, 405].includes(first.status)) {
    await save('purchase-plans', await fp('POST', `/v2/mf_purchase_plans/${encodeURIComponent(id)}/cancel`, { userId: user._id, json }), 'cancel', user)
  } else {
    const msg = (first.data as { error?: { message?: string } } | null)?.error?.message ?? `FinPrim returned HTTP ${first.status}`
    throw new ApiError(first.status === 429 ? 429 : 400, 'finprim_rejected', msg, first.data)
  }
  await refreshSip(user, id, true)
}

/** Skips the instalments between two dates (POST /v2/mf_purchase_plans/:id/skip_instructions). */
export async function skipSip(user: Row, id: string, from: string, to: string) {
  const { plan } = await refreshSip(user, id, true)
  if (plan.state !== 'active') throw new ApiError(409, 'not_active', 'Only an active SIP can skip instalments')
  await fp('POST', `/v2/mf_purchase_plans/${encodeURIComponent(id)}/skip_instructions`, { userId: user._id, json: { from, to } })
  await refreshSip(user, id, true)
}

/** "Pay again" on the SIP screen: debits one instalment from the mandate after FinPrim's own debit FAILED
 *  (POST /api/pg/payments/nach). In the sandbox, also an instalment made on the spot with no payment yet. */
export async function payInstalment(user: Row, id: string, purchaseId: string) {
  const { plan } = await refreshSip(user, id, true)
  const p = (await instalmentsOf(user, id)).find((x) => x.fp_id === purchaseId)
  if (!p) throw new ApiError(404, 'instalment_not_found', 'Instalment not found')
  if (!canPayByHand(p, await paymentFor(p))) {
    throw new ApiError(409, 'not_payable', 'FinPrim debits this instalment from your mandate by itself. You can pay it yourself only if that debit fails.')
  }
  if (paying.has(p.fp_id)) throw new ApiError(409, 'debit_in_progress', 'This instalment is already being debited')
  paying.add(p.fp_id)
  try {
    const created = await fp<Obj>('POST', '/api/pg/payments/nach', { userId: user._id, json: { amc_order_ids: [p.data.old_id], mandate_id: Number(plan.data?.payment_source) } })
    await save('payments', created, 'nach-create', user)
    if (created.id !== undefined) await save('payments', await fp('GET', `/api/pg/payments/${created.id}`, { userId: user._id }), 'fetch-after-create', user)
  } finally {
    paying.delete(p.fp_id)
  }
  await refreshSip(user, id, true)
}

/** Sandbox only: FinPrim makes the SIP's next instalment now instead of on its date (POST /v2/mf_purchases {plan}). */
export async function createInstalmentNow(user: Row, id: string) {
  sandboxOnly()
  const { plan } = await refreshSip(user, id, true)
  if (plan.state !== 'active') throw new ApiError(409, 'not_active', 'Only an active SIP has instalments')
  await save('purchases', await fp('POST', '/v2/mf_purchases', { userId: user._id, json: { plan: id } }), 'create-instalment', user)
  return refreshSip(user, id, true)
}

/** Sandbox only: mark an instalment's mandate debit paid or failed, as the bank would. */
export async function simulateInstalmentPayment(user: Row, id: string, purchaseId: string, status: 'SUCCESS' | 'FAILED') {
  sandboxOnly()
  await ownSip(user, id)
  const p = (await instalmentsOf(user, id)).find((x) => x.fp_id === purchaseId)
  if (!p) throw new ApiError(404, 'instalment_not_found', 'Instalment not found')
  const pay = await paymentFor(p)
  if (!pay) throw new ApiError(409, 'no_payment', 'This instalment hasn’t been debited yet')
  await fp('POST', `/api/pg/simulate/payments/${encodeURIComponent(pay.fp_id)}`, { userId: user._id, json: { status } })
  await refreshSip(user, id, true)
}

// ── What the screens show ───────────────────────────────────────────────────────────────────────────────────

export type SipStep = 'checking' | 'confirm' | 'starting' | 'active' | 'completed' | 'failed' | 'cancelled'
const STEP: Record<string, SipStep> = {
  created: 'checking', under_review: 'checking', review_completed: 'confirm', confirmed: 'starting', submitted: 'starting',
  active: 'active', completed: 'completed', failed: 'failed', cancelled: 'cancelled',
}

function instalmentView(p: Row, pay: Row | null) {
  const d = p.data as Obj
  const ps = pay?.data as Obj | undefined
  const failed = ['failed', 'reversed'].includes(p.state) || ps?.status === 'FAILED'
  const code = (d.failure_code as string) ?? (ps?.status === 'FAILED' ? (ps.failure_code as string) ?? 'payment_failed' : null)
  const step = p.state === 'successful' ? 'done' : p.state === 'cancelled' ? 'cancelled' : failed ? 'failed'
    : ps?.status === 'SUCCESS' || p.state !== 'pending' ? 'processing' : pay ? 'debit' : 'due'
  return {
    id: p.fp_id as string, old_id: (d.old_id as number) ?? null, step, state: p.state as string, amount: d.amount as number,
    scheduled_on: (d.scheduled_on as string) ?? null, traded_on: (d.traded_on as string) ?? null,
    units: (d.allotted_units as number) ?? null, nav: (d.purchased_price as number) ?? null,
    failure: failed ? { code, message: (code && FAILURE[code]) ?? 'This instalment didn’t go through.' } : null,
    payment: pay ? { id: pay.fp_id as string, status: (ps?.status as string) ?? 'PENDING' } : null,
    /** "Pay again" is offered: FinPrim's own debit FAILED (or, in the sandbox, an on-the-spot instalment has none). */
    can_pay: canPayByHand(p, pay),
  }
}

async function view(user: Row, plan: Row, fund: { name: string; fund_house: string | null } | undefined, withInstalments: boolean, problems: string[] = []) {
  const d = plan.data as Obj
  const mandate = await (await appDb()).collection('fp_mandates').findOne({ fp_id: String(d.payment_source ?? ''), user_id: user._id })
  const instalments = withInstalments
    ? await Promise.all((await instalmentsOf(user, plan.fp_id)).map(async (p) => instalmentView(p, await paymentFor(p))))
    : []
  return {
    id: plan.fp_id as string, step: STEP[plan.state] ?? 'checking', state: plan.state as string, isin: d.scheme as string,
    fund: fund ?? { name: d.scheme as string, fund_house: null }, amount: d.amount as number, frequency: d.frequency as string,
    installment_day: (d.installment_day as number) ?? null, number_of_installments: (d.number_of_installments as number) ?? null,
    remaining_installments: (d.remaining_installments as number) ?? null,
    start_date: (d.start_date as string) ?? null, end_date: (d.end_date as string) ?? null,
    next_installment_date: (d.next_installment_date as string) ?? null, previous_installment_date: (d.previous_installment_date as string) ?? null,
    created_at: (d.created_at as string) ?? null, activated_at: (d.activated_at as string) ?? null, cancelled_at: (d.cancelled_at as string) ?? null,
    failure: plan.state === 'failed' ? (d.failure_reason as string) ?? (d.failure_code as string) ?? 'FinPrim didn’t accept this SIP.' : null,
    mandate: mandate ? mandateView(mandate, null) : null, instalments, problems, sandbox: isFpSandbox(),
  }
}
export type SipView = Awaited<ReturnType<typeof view>>

export async function sipView(user: Row, id: string, problems: string[] = []) {
  const r = await refreshSip(user, id)
  const names = await fundNames([r.plan.data?.scheme as string])
  return view(user, r.plan, names.get(r.plan.data?.scheme as string), true, [...problems, ...r.problems])
}

/** The user's SIPs, newest first (our copies; each SIP page refreshes its own from FinPrim). */
export async function listSips(user: Row) {
  const rows = await (await appDb()).collection('fp_purchase_plans').find({ user_id: user._id }).sort({ created_at: -1 }).limit(100).toArray()
  const names = await fundNames([...new Set(rows.map((r) => r.data?.scheme as string))])
  return Promise.all(rows.map((r: Document) => view(user, r as Row, names.get(r.data?.scheme as string), false)))
}
