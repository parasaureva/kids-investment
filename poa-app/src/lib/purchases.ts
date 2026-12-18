import type { Document, WithId } from 'mongodb'
import { appDb, mfDataDb, userDataDb } from './db'
import { fp, isFpSandbox } from './finprim'
import { ApiError } from './http'
import { amountProblem, type AmountLimits } from './amount'
import { recordConsent } from './consents'
import { cleanText, purchaseRules } from './funds'
import { sendOtp, verifyOtp } from './otp'
import { resourceByKey } from './fp/catalog'
import { objectsIn, saveObjects } from './fp/store'
import { canSell, getSchemePlan } from './fp/schemes'
import { thresholdsFor, type SchemePlan } from './fp/limits'
import { kycOfAccount } from './fp/kyc'

// Phase 2: lumpsum purchases through FinPrim's cybrillapoa gateway (ONDC), the order the console proved and FinPrim's
// checkout guide gives (https://docs.fintechprimitives.com/fp-cybrillapoa-gateway/custom-checkout):
//   1. POST  /v2/mf_purchases                    → under_review; FinPrim reviews it in the background → pending
//   2. OTP to the investor's own mobile (SEBI two-factor consent), then
//      PATCH /v2/mf_purchases {consent}          (consent and state can't go in one request)
//   3. POST  /api/pg/payments/netbanking         UPI only: {type: uri} (QR / app) or {type: collect, vpa}
//   4. PATCH /v2/mf_purchases {state: confirmed} → submitted; the payment's upi.uri appears after this
//   5. The investor pays (sandbox: POST /api/pg/simulate/payments/:id)
//   6. The registrar processes it → successful (units, NAV, folio) or failed. Sandbox: amounts ending 0 succeed, 1 fail.
// Saved like the console saves (src/lib/fp/store.ts), with source "app":
//   purchase → poa_app.fp_purchases   payment → poa_app.fp_payments (data.amc_order_ids = [purchase old_id])
//   every call → poa_app.poa_api_logs (service "finprim")
//   consent OTP → poa_app.otp_requests (purpose order_consent)   consent text → poa_app.consents (type order_consent)

type Row = WithId<Document>
type Obj = Record<string, unknown>

const PURCHASES = resourceByKey('purchases')!
const PAYMENTS = resourceByKey('payments')!
const save = async (key: 'purchases' | 'payments', data: unknown, op: string, user: Row) =>
  saveObjects(key === 'purchases' ? PURCHASES : PAYMENTS, objectsIn(data), op, user._id, 'app')

const FINAL = ['successful', 'failed', 'cancelled', 'reversed']
const REFRESH_MS = 4000

/** Why an order failed, in plain words (FinPrim failure codes seen in the sandbox and the docs). */
const FAILURE: Record<string, string> = {
  fp_payment_url_unused: 'The payment link expired before it was used.',
  fp_payment_expired: 'The payment wasn’t made in time.',
  payment_auth: 'The payment wasn’t authorised.',
  tpv_failed: 'The money came from a different bank account than your registered one.',
  pan_kyc_incomplete: 'Your KYC isn’t complete with the KRA.',
  order_processing_error: 'The fund house couldn’t process the order.',
}

// ── Funds ───────────────────────────────────────────────────────────────────────────────────────────────────

export type Availability = { available: boolean; reason: string | null }

/** Whether the app can sell this fund: on FinPrim's gateway, active, a Regular plan (ARN), and open to lumpsum. */
export async function fundAvailability(isin: string): Promise<Availability & { plan: SchemePlan | null }> {
  let plan: SchemePlan | null
  try { plan = await getSchemePlan(isin) } catch {
    return { available: false, reason: 'We couldn’t check this fund right now. Try again in a little while.', plan: null }
  }
  const no = (reason: string) => ({ available: false, reason, plan })
  if (!plan) return no('Not available to buy here yet.')
  if (!plan.active) return no('This fund isn’t accepting orders right now.')
  if (plan.type && plan.type !== 'regular') return no('Only Regular plans can be bought here.')
  if (!thresholdsFor(plan, 'lumpsum').length) return no('One-time investments aren’t allowed in this fund.')
  if (!canSell(plan)) return no('This fund can’t be bought here.')
  return { available: true, reason: null, plan }
}

/**
 * A fund FinPrim sells that surplo's list doesn't have (surplo lists Growth plans only, e.g. the IDCW test ISIN
 * INF109K01423): name, fund house and option from Fund Scheme V2; no NAV, returns or details. Null if FinPrim doesn't know it.
 */
export async function finprimOnlyFund(isin: string) {
  const plan = await getSchemePlan(isin).catch(() => null)
  if (!plan) return null
  const title = (s?: string) => (s ?? '').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bIcici\b/g, 'ICICI')
  const option = plan.option ? ` - ${plan.option.replace(/_/g, ' ').toUpperCase()}` : ''
  const [surplo, sale] = await Promise.all([purchaseRules(isin), fundAvailability(isin)])
  // Amount limits from FinPrim (what orders are checked against); the rest (cut-off, lock-in…) from surplo if it has the ISIN.
  const t = thresholdsFor(plan, 'lumpsum')[0]
  const rules = surplo ? {
    ...surplo, min_purchase: t?.amount_min ?? null, min_additional_purchase: t?.additional_amount_min ?? null,
    sip_available: thresholdsFor(plan, 'sip').length > 0,
  } : null
  return {
    isin, name: `${title(plan.mf_scheme?.name)}${option}`, fund_name: title(plan.mf_scheme?.name), fund_house: title(plan.mf_fund?.name),
    category: null, sub_category: null, plan: plan.type === 'direct' ? 'Direct' : 'Regular', nav: null,
    returns: { '1m': null, '6m': null, '1y': null, '3y_cagr': null, '5y_cagr': null, since_inception_cagr: null },
    purchasable: sale.available, not_purchasable_reason: sale.reason, rules, extras: null,
    risk_stats: { max_drawdown: null, sharpe_3y: null, volatility_3y: null },
  }
}

/** The folio the user already holds this fund in (a successful earlier purchase), for "additional purchase" limits. */
async function heldFolio(user: Row, isin: string): Promise<string | null> {
  const p = await (await appDb()).collection('fp_purchases').findOne(
    { user_id: user._id, 'data.scheme': isin, state: 'successful', 'data.folio_number': { $nin: [null, ''] } }, { sort: { updated_at: -1 } })
  return (p?.data?.folio_number as string) ?? null
}

/** FinPrim's lumpsum limits for this user and fund: the first-purchase ones, or the additional ones once a folio exists. */
function limitsOf(plan: SchemePlan, folio: string | null): AmountLimits {
  const t = thresholdsFor(plan, 'lumpsum')[0]
  const add = Boolean(folio)
  const pick = (a?: number | null, b?: number | null) => (add && a != null ? a : b) ?? null
  const max = pick(t?.additional_amount_max, t?.amount_max)
  return {
    min: pick(t?.additional_amount_min, t?.amount_min),
    max: max && max < 99_999_999 ? max : null, // FinPrim uses 999999999 for "no maximum"
    multiple: pick(t?.additional_amount_multiples, t?.amount_multiples),
    first_purchase: !add,
  }
}

export async function purchaseLimits(user: Row, isin: string) {
  const a = await fundAvailability(isin)
  return { availability: { available: a.available, reason: a.reason }, limits: a.plan ? limitsOf(a.plan, await heldFolio(user, isin)) : null }
}

// ── The investor's FinPrim setup (from Phase 1) ─────────────────────────────────────────────────────────────

/** The investment account, the bank that pays (the folio's payout bank, so the payment passes the bank-account check)
 * and the mobile / email consent must use (the folio defaults: the investor's own). */
async function setupOf(user: Row) {
  const ud = await userDataDb()
  const account = await ud.collection('investment_accounts').findOne({ user_id: user._id }, { sort: { created_at: -1 } })
  if (user.onboarding_stage !== 'READY' || !account?.fp_id) {
    throw new ApiError(409, 'not_ready', 'Finish setting up your investment account before investing')
  }
  const defaults = (account.data?.folio_defaults ?? {}) as Obj
  const [bank, phone, email] = await Promise.all([
    ud.collection('bank_accounts').findOne({ user_id: user._id, fp_id: defaults.payout_bank_account ?? { $exists: true } }),
    ud.collection('phone_numbers').findOne({ user_id: user._id, ...(defaults.communication_mobile_number ? { fp_id: defaults.communication_mobile_number } : {}) }),
    ud.collection('email_addresses').findOne({ user_id: user._id, ...(defaults.communication_email_address ? { fp_id: defaults.communication_email_address } : {}) }),
  ])
  const bankOldId = bank?.data?.old_id
  if (typeof bankOldId !== 'number') throw new ApiError(409, 'no_bank_account', 'Your bank account isn’t set up for payments yet')
  const mobile = (phone?.data?.number as string) ?? user.phone
  const mail = (email?.data?.email as string) ?? user.email
  if (!mobile || !mail) throw new ApiError(409, 'no_contact', 'Your investment account has no mobile number or email')
  return {
    account: account.fp_id as string, bankOldId,
    bank: `${bank?.bank_name ?? bank?.data?.bank_name ?? 'Bank'} XXXX${bank?.account_number_last4 ?? String(bank?.data?.account_number ?? '').slice(-4)}`,
    mobile, email: mail,
  }
}

const ipFor = (ip: string | null) => (!ip || ['::1', '::ffff:127.0.0.1'].includes(ip) ? '127.0.0.1' : ip.replace(/^::ffff:/, ''))

// ── Orders ──────────────────────────────────────────────────────────────────────────────────────────────────

export async function placePurchase(user: Row, input: { isin: string; amount: number }, ip: string | null): Promise<string> {
  const setup = await setupOf(user)
  const a = await fundAvailability(input.isin)
  if (!a.available || !a.plan) throw new ApiError(409, 'fund_unavailable', a.reason ?? 'This fund can’t be bought here')
  const folio = await heldFolio(user, input.isin)
  const problem = amountProblem(input.amount, limitsOf(a.plan, folio))
  if (problem) throw new ApiError(400, 'validation_failed', problem, { amount: [problem] })

  // FinPrim only checks KYC at the fund house, after the money is paid; check it first (POST /poa/pre_verifications).
  const kyc = await kycOfAccount(setup.account)
  if (!kyc.verified) throw new ApiError(409, 'kyc_not_verified', `Your KYC isn’t verified: ${kyc.message}`)

  const created = await fp<Obj>('POST', '/v2/mf_purchases', {
    userId: user._id,
    json: {
      mf_investment_account: setup.account, scheme: input.isin, amount: input.amount, user_ip: ipFor(ip), gateway: 'ondc',
      ...(folio ? { folio_number: folio } : {}),
    },
  })
  await save('purchases', created, 'create', user)
  return String(created.id)
}

/** One of the user's own purchases (the app's copy). */
async function own(user: Row, id: string): Promise<Row> {
  const p = await (await appDb()).collection('fp_purchases').findOne({ fp_id: id, user_id: user._id })
  if (!p) throw new ApiError(404, 'order_not_found', 'Order not found')
  return p
}

async function paymentFor(purchase: Row): Promise<Row | null> {
  const oldId = purchase.data?.old_id
  if (typeof oldId !== 'number') return null
  return (await appDb()).collection('fp_payments').findOne({ user_id: purchase.user_id, 'data.amc_order_ids': oldId }, { sort: { created_at: -1 } })
}

/** Brings our copy of the order (and its payment) up to date with FinPrim, at most every few seconds unless forced. */
async function refresh(user: Row, id: string, force = false): Promise<Row> {
  const purchase = await own(user, id)
  const payment = await paymentFor(purchase)
  const fresh = Date.now() - new Date(purchase.updated_at).getTime() < REFRESH_MS
  if (!force && (fresh || FINAL.includes(purchase.state))) return purchase
  await save('purchases', await fp('GET', `/v2/mf_purchases/${encodeURIComponent(id)}`, { userId: user._id }), 'fetch', user)
  if (payment) await save('payments', await fp('GET', `/api/pg/payments/${encodeURIComponent(payment.fp_id)}`, { userId: user._id }), 'fetch', user)
  return own(user, id)
}

/** Step 2a: an OTP to the investor's own mobile, once FinPrim has reviewed the order. */
export async function sendConsentOtp(user: Row, id: string, ip: string | null) {
  const purchase = await refresh(user, id, true)
  if (purchase.state !== 'pending') throw new ApiError(409, 'not_ready_for_consent', 'This order isn’t waiting for your confirmation')
  const setup = await setupOf(user)
  return { ...(await sendOtp(setup.mobile, ip, 'order_consent')), mobile: `XXXXXX${setup.mobile.slice(-4)}` }
}

export type PayWith = { type: 'uri' } | { type: 'collect'; vpa: string }

/**
 * Steps 2b–4: check the OTP, send consent, create the UPI payment, confirm. Safe to run again after a failure part-way:
 * an order that already has its payment only needs confirming (the OTP was checked when that payment was made).
 */
export async function confirmPurchase(user: Row, id: string, input: { otp?: string; pay_with: PayWith }, ip: string | null) {
  let purchase = await refresh(user, id, true)
  if (purchase.state !== 'pending') return
  const setup = await setupOf(user)
  let payment = await paymentFor(purchase)

  if (!payment) {
    if (!input.otp) throw new ApiError(400, 'validation_failed', 'Enter the OTP', { otp: ['Enter the OTP'] })
    await verifyOtp(setup.mobile, input.otp, 'order_consent')
    await recordConsent(user._id, 'order_consent', ip)
    const consent = purchase.data?.consent as Obj | undefined
    if (consent?.mobile !== setup.mobile || consent?.email !== setup.email) {
      await save('purchases', await fp('PATCH', '/v2/mf_purchases', {
        userId: user._id, json: { id, consent: { email: setup.email, isd_code: '91', mobile: setup.mobile } },
      }), 'consent', user)
    }
    purchase = await own(user, id)
    const created = await fp<Obj>('POST', '/api/pg/payments/netbanking', {
      userId: user._id,
      json: {
        amc_order_ids: [purchase.data?.old_id], method: 'UPI', provider_name: 'ONDC', bank_account_id: setup.bankOldId,
        upi: input.pay_with.type === 'collect' ? { type: 'collect', vpa: input.pay_with.vpa } : { type: 'uri' },
      },
    })
    await save('payments', created, 'create', user)
    // The create answer has only id / token_url / upi; fetch the whole payment (status, amount, order ids).
    await save('payments', await fp('GET', `/api/pg/payments/${created.id}`, { userId: user._id }), 'fetch-after-create', user)
    payment = await paymentFor(purchase)
  }

  await save('purchases', await fp('PATCH', '/v2/mf_purchases', { userId: user._id, json: { id, state: 'confirmed' } }), 'confirm', user)
  await refresh(user, id, true)
}

/** Sandbox only: mark the order's payment paid (or failed), as the investor's bank would. */
export async function simulatePayment(user: Row, id: string, status: 'SUCCESS' | 'FAILED') {
  if (!isFpSandbox()) throw new ApiError(403, 'sandbox_only', 'Payments can only be simulated in the sandbox')
  const purchase = await refresh(user, id, true)
  const payment = await paymentFor(purchase)
  if (!payment) throw new ApiError(409, 'no_payment', 'This order has no payment yet')
  await fp('POST', `/api/pg/simulate/payments/${encodeURIComponent(payment.fp_id)}`, { userId: user._id, json: { status } })
  await refresh(user, id, true)
}

/** Cancels an order the user hasn't confirmed yet (no payment made). FinPrim allows it only once the order is pending. */
export async function cancelPurchase(user: Row, id: string) {
  const purchase = await refresh(user, id, true)
  if (purchase.state !== 'pending' || await paymentFor(purchase)) {
    throw new ApiError(409, 'cannot_cancel', 'This order can’t be cancelled any more')
  }
  await save('purchases', await fp('POST', `/v2/mf_purchases/${encodeURIComponent(id)}/cancel`, { userId: user._id }), 'cancel', user)
}

// ── What the screens show ───────────────────────────────────────────────────────────────────────────────────

/** Where the order is, for the screen: what to show and what the investor can do next. */
export type OrderStep = 'checking' | 'confirm' | 'finishing' | 'link' | 'pay' | 'collect' | 'processing' | 'done' | 'failed' | 'cancelled'

function stepOf(purchase: Row, payment: Row | null): OrderStep {
  const p = purchase.state as string
  const pay = payment?.data as Obj | undefined
  if (p === 'successful') return 'done'
  if (p === 'cancelled') return 'cancelled'
  if (p === 'failed' || p === 'reversed') return 'failed'
  if (p === 'under_review') return 'checking'
  if (p === 'pending') return payment ? 'finishing' : 'confirm'
  // confirmed / submitted
  if (pay?.status === 'SUCCESS') return 'processing'
  if (pay?.status === 'FAILED') return 'failed'
  const upi = (pay?.upi ?? {}) as Obj
  if (upi.type === 'collect') return 'collect'
  return upi.uri ? 'pay' : 'link'
}

async function fundNames(isins: string[]) {
  const rows = await (await mfDataDb()).collection('amfi_data')
    .find({ isin_growth: { $in: isins } }, { projection: { _id: 0, isin_growth: 1, scheme_plan: 1, fund_name: 1, fund_house: 1 } }).toArray()
  return new Map(rows.map((r) => [r.isin_growth as string, {
    name: cleanText((r.scheme_plan as string) || (r.fund_name as string)), fund_house: cleanText((r.fund_house as string) ?? null),
  }]))
}

function view(purchase: Row, payment: Row | null, fund: { name: string; fund_house: string | null } | undefined) {
  const d = purchase.data as Obj
  const pay = payment?.data as Obj | undefined
  const step = stepOf(purchase, payment)
  const code = (d.failure_code as string) ?? (pay?.status === 'FAILED' ? (pay.failure_code as string) ?? 'payment_failed' : null)
  const upi = (pay?.upi ?? {}) as Obj
  return {
    id: purchase.fp_id as string, old_id: (d.old_id as number) ?? null, step, state: purchase.state as string,
    isin: d.scheme as string, fund: fund ?? { name: d.scheme as string, fund_house: null },
    amount: d.amount as number, created_at: (d.created_at as string) ?? null,
    scheduled_on: (d.scheduled_on as string) ?? null, traded_on: (d.traded_on as string) ?? null,
    units: (d.allotted_units as number) ?? null, nav: (d.purchased_price as number) ?? null,
    invested: (d.purchased_amount as number) ?? null, folio_number: (d.folio_number as string) ?? null,
    failure: step === 'failed' ? { code, message: (code && FAILURE[code]) ?? 'The order didn’t go through.' } : null,
    payment: pay ? {
      id: payment!.fp_id as string, status: pay.status as string, type: (upi.type as string) ?? null,
      uri: (upi.uri as string) || null, vpa: (upi.vpa as string) ?? null, amount: (pay.amount as number) ?? null,
    } : null,
    sandbox: isFpSandbox(),
  }
}
export type PurchaseView = ReturnType<typeof view>

export async function purchaseView(user: Row, id: string) {
  const purchase = await refresh(user, id)
  const [payment, names] = await Promise.all([paymentFor(purchase), fundNames([purchase.data?.scheme as string])])
  const setup = await setupOf(user).catch(() => null)
  return { ...view(purchase, payment, names.get(purchase.data?.scheme as string)), pays_from: setup?.bank ?? null }
}

/** The user's orders, newest first (our copies; each order page refreshes its own from FinPrim). */
export async function listPurchases(user: Row) {
  const db = await appDb()
  const rows = await db.collection('fp_purchases').find({ user_id: user._id }).sort({ created_at: -1 }).limit(100).toArray()
  const oldIds = rows.map((r) => r.data?.old_id).filter((x) => typeof x === 'number')
  const payments = await db.collection('fp_payments').find({ user_id: user._id, 'data.amc_order_ids': { $in: oldIds } }).sort({ created_at: 1 }).toArray()
  const byOrder = new Map<number, Row>()
  for (const p of payments) for (const o of (p.data?.amc_order_ids ?? []) as number[]) byOrder.set(o, p)
  const names = await fundNames([...new Set(rows.map((r) => r.data?.scheme as string))])
  return rows.map((r) => view(r, byOrder.get(r.data?.old_id) ?? null, names.get(r.data?.scheme as string)))
}
