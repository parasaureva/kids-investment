import { ObjectId, type Document, type WithId } from 'mongodb'
import { decrypt } from './crypto'
import { appDb, mfDataDb, userDataDb } from './db'
import { ApiError } from './http'
import { amountProblem, type AmountLimits } from './amount'
import { fundCard, LISTED, purchaseRules } from './funds'
import { send } from './ondc/client'
import { newTransactionId } from './ondc/context'
import {
  confirmMessage, initMessage, missingOndcConfig, newPaymentMessage, selectMessage, statusMessage, authFor,
  type PayChoice, type ReadOrder, type SourceBank,
} from './ondc/fis14'

// Lumpsum orders on ONDC. Our side of each step; the ONDC message shapes live in ./ondc/fis14.ts.
//   create (DRAFT) → /select (SELECTING) → on_select → [forms] → /init (INITIATING) → on_init (CREATED)
//   → user confirms → /confirm (CONFIRMING) → on_confirm (ACCEPTED + payment link) → on_status / on_update
//   (payment PAID, units allotted) → COMPLETED.
// Tables: orders, order_items, order_fulfillments, order_payments, order_forms, order_history.

type HistoryEntry = { object: 'order' | 'item' | 'fulfillment' | 'payment' | 'form'; object_id?: string | null; from?: string | null; to: string; action?: string | null; message_id?: string | null; note?: string | null }

export async function recordHistory(orderId: ObjectId, entries: HistoryEntry[]) {
  if (!entries.length) return
  const at = new Date()
  await (await appDb()).collection('order_history').insertMany(entries.map((e) => ({
    order_id: orderId, object: e.object, object_id: e.object_id ?? null, from: e.from ?? null, to: e.to,
    action: e.action ?? null, message_id: e.message_id ?? null, note: e.note ?? null, at,
  })))
}

async function setStatus(order: WithId<Document>, to: string, action: string | null, extra: Document = {}, note: string | null = null) {
  await (await appDb()).collection('orders').updateOne({ _id: order._id }, { $set: { status: to, updated_at: new Date(), ...extra } })
  if (order.status !== to) await recordHistory(order._id, [{ object: 'order', object_id: order.poa_order_id ?? null, from: order.status, to, action, note }])
}

/** Everything stored for one order. Lumpsum orders have exactly one item and one fulfillment. */
async function load(orderId: ObjectId) {
  const db = await appDb()
  const order = await db.collection('orders').findOne({ _id: orderId })
  if (!order) throw new ApiError(404, 'order_not_found', 'Order not found')
  const [item, fulfillment, payments, forms] = await Promise.all([
    db.collection('order_items').findOne({ order_id: orderId }),
    db.collection('order_fulfillments').findOne({ order_id: orderId }),
    db.collection('order_payments').find({ order_id: orderId }).sort({ attempt: -1 }).toArray(),
    db.collection('order_forms').find({ order_id: orderId }).sort({ created_at: 1 }).toArray(),
  ])
  if (!item || !fulfillment || !payments.length) throw new ApiError(500, 'order_incomplete', 'Order rows are missing')
  return { order, item, fulfillment, payment: payments[0], payments, forms }
}

export async function findOwnOrder(userId: ObjectId, id: string) {
  if (!ObjectId.isValid(id)) throw new ApiError(404, 'order_not_found', 'Order not found')
  const order = await (await appDb()).collection('orders').findOne({ _id: new ObjectId(id), user_id: userId })
  if (!order) throw new ApiError(404, 'order_not_found', 'Order not found')
  return order
}

/** POA's catalog entry for an ISIN and its LUMPSUM fulfillment id (from /on_search). */
async function catalogLumpsum(isin: string) {
  const row = await (await appDb()).collection('poa_catalog').findOne({ isin })
  const ff = (row?.fulfillments as { id: string; type: string }[] | undefined)?.find((f) => f.type === 'LUMPSUM')
  return row && ff && row.provider_id ? { providerId: row.provider_id as string, itemId: row.poa_item_id as string, fulfillmentId: ff.id } : null
}

async function defaultBank(user: WithId<Document>) {
  if (!user.default_bank_account_id) throw new ApiError(409, 'no_bank_account', 'Add and verify a bank account first')
  const bank = await (await userDataDb()).collection('bank_accounts').findOne({ _id: user.default_bank_account_id, user_id: user._id })
  if (!bank || bank.verification_status !== 'verified') throw new ApiError(409, 'no_bank_account', 'Your bank account is not verified yet')
  return bank
}

function sourceBank(user: WithId<Document>, bank: WithId<Document>): SourceBank {
  return { ifsc: bank.ifsc_code, accountNumber: decrypt(bank.account_number_encrypted), holderName: user.name ?? '', accountType: bank.account_type }
}

/** A form the investor already filled (its submission id goes into the next /select and /init). */
function submittedForm(forms: WithId<Document>[]) {
  const f = [...forms].reverse().find((x) => x.submission_id && (x.status === 'SUBMITTED' || x.status === 'SUCCESS'))
  return f ? { id: f.form_id as string, submissionId: f.submission_id as string } : null
}

// ── Create ───────────────────────────────────────────────────────────────────────────────────────────────────

export type LumpsumInput = { isin: string; amount: number; payment_mode: PayChoice }

/** Saves a DRAFT lumpsum order after checking the fund's limits, then sends /select if POA is connected. */
export async function createLumpsum(user: WithId<Document>, input: LumpsumInput, ip: string | null) {
  if (user.onboarding_stage !== 'READY') throw new ApiError(403, 'not_ready', 'Finish KYC and add a bank account before investing')
  const db = await appDb()

  const amfi = await (await mfDataDb()).collection('amfi_data').findOne({ ...LISTED, isin_growth: input.isin })
  if (!amfi) throw new ApiError(404, 'fund_not_found', 'No listed fund with this ISIN')
  const fund = fundCard(amfi)
  const rules = await purchaseRules(input.isin)
  if (!rules) throw new ApiError(409, 'not_purchasable', "This fund isn't open for purchase right now")

  const limits = await amountLimits(user._id, input.isin)
  const problem = amountProblem(input.amount, limits)
  if (problem) throw new ApiError(400, 'validation_failed', problem, { amount: [problem] })

  const bank = await defaultBank(user)
  if (input.payment_mode === 'NETBANKING' && bank.netbanking_supported === false) {
    throw new ApiError(400, 'netbanking_not_supported', `${bank.bank_name ?? 'Your bank'} doesn't support netbanking for mutual funds. Pay with UPI.`)
  }

  const now = new Date()
  const orderId = new ObjectId()
  await db.collection('orders').insertOne({
    _id: orderId, user_id: user._id, transaction_id: newTransactionId(), poa_order_id: null, kind: 'lumpsum', status: 'DRAFT',
    parent_order_id: null, quote: null, bpp_terms: null, last_action: null, last_message_id: null, error: null,
    investor_ip: ip, created_at: now, updated_at: now,
  })
  await db.collection('order_items').insertOne({
    order_id: orderId, poa_item_id: null, scheme_item_id: null, isin: input.isin, name: fund.name, amc_name: fund.fund_house,
    selected: { value: input.amount, unit: 'INR' }, allocated_units: null, price: null, nav: null, nav_date: null,
    fulfillment_ids: [], payment_ids: [], created_at: now, updated_at: now,
  })
  await db.collection('order_fulfillments').insertOne({
    order_id: orderId, poa_fulfillment_id: null, type: 'LUMPSUM', state: null, folio_number: null, folio_options: [], schedule: null,
    customer: { pan: user.pan, phone: user.phone, ip }, agent: { arn: process.env.ONDC_ARN ?? null, euin: process.env.ONDC_EUIN ?? null },
    rta_source_ref: null, thresholds: null, created_at: now, updated_at: now,
  })
  await db.collection('order_payments').insertOne({
    order_id: orderId, poa_payment_id: null, collected_by: 'BPP', type: 'PRE_FULFILLMENT', status: 'CHOSEN',
    mode: input.payment_mode, auth: authFor(input.payment_mode), amount: input.amount, currency: 'INR', url: null, vpa: null,
    mandate_id: null, mandate_limit: null, bank_account_id: bank._id,
    source_bank: { ifsc: bank.ifsc_code, bank_name: bank.bank_name ?? null, last4: bank.account_number_last4 },
    utr: null, attempt: 1, created_at: now, updated_at: now,
  })
  await recordHistory(orderId, [{ object: 'order', to: 'DRAFT', note: `Lumpsum ₹${input.amount} by ${input.payment_mode}` }])

  if (!missingOndcConfig().length) {
    try { await sendSelect(orderId) } catch (e) { if (!(e instanceof ApiError)) throw e } // saved on the order; the page offers "Try again"
  }
  return orderId
}

/** First purchase uses the scheme's minimum; once the user holds the fund, the (lower) additional-purchase minimum. */
export async function amountLimits(userId: ObjectId, isin: string): Promise<AmountLimits> {
  const rules = await purchaseRules(isin)
  const db = await appDb()
  const orderIds = (await db.collection('order_items').find({ isin }, { projection: { order_id: 1 } }).toArray()).map((i) => i.order_id)
  const held = orderIds.length > 0 && Boolean(await db.collection('orders').findOne({ _id: { $in: orderIds }, user_id: userId, status: 'COMPLETED' }))
  return {
    min: (held ? rules?.min_additional_purchase : rules?.min_purchase) ?? null,
    max: rules?.max_purchase ?? null,
    multiple: rules?.purchase_multiple ?? null,
    first_purchase: !held,
  }
}

// ── Requests to POA ──────────────────────────────────────────────────────────────────────────────────────────

/** Records a failed send on the order and passes the error on. */
async function guarded<T>(order: WithId<Document>, fallbackStatus: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    const err = e instanceof ApiError ? { code: e.code, message: e.message } : { code: 'internal_error', message: 'Something went wrong' }
    await setStatus(order, fallbackStatus, null, { error: err }, err.message)
    throw e
  }
}

function assertConnected() {
  const missing = missingOndcConfig()
  if (missing.length) throw new ApiError(503, 'ordering_not_connected', `Ordering isn't connected to POA yet (missing ${missing.join(', ')})`)
}

/** /select — first step, and again after the investor fills a form. */
export async function sendSelect(orderId: ObjectId) {
  assertConnected()
  const { order, item, fulfillment, forms } = await load(orderId)
  const cat = await catalogLumpsum(item.isin)
  if (!cat) {
    const err = { code: 'not_in_catalog', message: "POA's catalog doesn't list this fund for lumpsum yet (run a catalog sync)" }
    await setStatus(order, 'DRAFT', null, { error: err })
    throw new ApiError(409, err.code, err.message)
  }
  await guarded(order, order.status === 'FORMS_PENDING' ? 'FORMS_PENDING' : 'DRAFT', () => send('select', order.transaction_id, selectMessage({
    ...cat, amount: item.selected.value, pan: fulfillment.customer.pan, form: submittedForm(forms),
  }), { orderId }))
  const db = await appDb()
  await db.collection('order_items').updateOne({ _id: item._id }, { $set: { poa_item_id: cat.itemId, updated_at: new Date() } })
  await db.collection('order_fulfillments').updateOne({ _id: fulfillment._id }, { $set: { poa_fulfillment_id: cat.fulfillmentId, updated_at: new Date() } })
  await setStatus(order, 'SELECTING', 'select', { error: null })
}

/** /init — sent automatically once on_select has no pending form. */
export async function sendInit(orderId: ObjectId) {
  const { order, item, fulfillment, payment, forms } = await load(orderId)
  await guarded(order, 'READY_TO_INIT', async () => assertConnected())
  const user = await (await userDataDb()).collection('users').findOne({ _id: order.user_id })
  if (!user) throw new ApiError(404, 'user_not_found', 'User not found')
  const bank = await defaultBank(user)
  const cat = await catalogLumpsum(item.isin)
  if (!cat) throw new ApiError(409, 'not_in_catalog', "POA's catalog doesn't list this fund")
  await guarded(order, 'READY_TO_INIT', () => send('init', order.transaction_id, initMessage({
    ...cat, itemId: item.poa_item_id ?? cat.itemId, fulfillmentId: fulfillment.poa_fulfillment_id ?? cat.fulfillmentId,
    amount: item.selected.value, pan: fulfillment.customer.pan, form: submittedForm(forms),
    folio: (fulfillment.folio_options as { number: string }[] | undefined)?.[0]?.number ?? null, // CHECK: let the investor pick
    ip: order.investor_ip ?? null, phone: user.phone, mode: payment.mode, bank: sourceBank(user, bank),
  }), { orderId }))
  await setStatus(order, 'INITIATING', 'init', { error: null })
}

/** /confirm — the investor tapped "Confirm & pay" on the review screen. */
export async function sendConfirm(orderId: ObjectId) {
  assertConnected()
  const { order, item, fulfillment, payment } = await load(orderId)
  if (order.status !== 'CREATED') throw new ApiError(409, 'not_ready_to_confirm', 'This order is not waiting for confirmation')
  const cat = await catalogLumpsum(item.isin)
  if (!order.poa_order_id || !payment.poa_payment_id || !cat) throw new ApiError(409, 'not_ready_to_confirm', 'POA has not created this order yet')
  await guarded(order, 'CREATED', () => send('confirm', order.transaction_id, confirmMessage({
    providerId: cat.providerId, orderId: order.poa_order_id, itemId: item.poa_item_id ?? cat.itemId,
    fulfillmentId: fulfillment.poa_fulfillment_id, paymentId: payment.poa_payment_id, amount: item.selected.value, mode: payment.mode,
  }), { orderId }))
  await setStatus(order, 'CONFIRMING', 'confirm', { error: null })
}

/** /update — new payment link after a failed or abandoned payment. */
export async function sendNewPayment(orderId: ObjectId, mode?: PayChoice) {
  assertConnected()
  const { order, item, payment } = await load(orderId)
  if (order.status !== 'ACCEPTED' || payment.status === 'PAID') throw new ApiError(409, 'cannot_retry', 'This order has nothing to pay')
  const user = (await (await userDataDb()).collection('users').findOne({ _id: order.user_id }))!
  const bank = await defaultBank(user)
  const chosen = mode ?? payment.mode
  await send('update', order.transaction_id, newPaymentMessage(order.poa_order_id, item.selected.value, sourceBank(user, bank), chosen), { orderId })
  const now = new Date()
  await (await appDb()).collection('order_payments').insertOne({
    order_id: orderId, poa_payment_id: null, collected_by: 'BPP', type: 'PRE_FULFILLMENT', status: 'CHOSEN', mode: chosen,
    auth: authFor(chosen), amount: item.selected.value, currency: 'INR', url: null, vpa: null, mandate_id: null, mandate_limit: null,
    bank_account_id: bank._id, source_bank: payment.source_bank ?? null, utr: null, attempt: (payment.attempt ?? 1) + 1,
    created_at: now, updated_at: now,
  })
  await recordHistory(orderId, [{ object: 'payment', from: payment.status, to: 'CHOSEN', action: 'update', note: 'New payment requested' }])
}

/** /status — ask POA for the latest state (the page's "Refresh"). */
export async function sendStatus(orderId: ObjectId) {
  assertConnected()
  const { order } = await load(orderId)
  if (!order.poa_order_id) throw new ApiError(409, 'not_placed', 'POA has not created this order yet')
  await send('status', order.transaction_id, statusMessage(order.poa_order_id), { orderId })
}

/** Moves the order on from wherever it stopped (not connected, send failed, form filled). */
export async function resume(orderId: ObjectId) {
  const { order } = await load(orderId)
  if (['DRAFT', 'FORMS_PENDING'].includes(order.status)) return sendSelect(orderId)
  if (order.status === 'READY_TO_INIT') return sendInit(orderId)
  throw new ApiError(409, 'nothing_to_resume', 'This order is already with POA')
}

export async function cancelDraft(orderId: ObjectId) {
  const { order } = await load(orderId)
  if (!['DRAFT', 'FORMS_PENDING', 'READY_TO_INIT'].includes(order.status)) {
    throw new ApiError(409, 'cannot_cancel', 'Only orders that POA has not created yet can be cancelled here')
  }
  await setStatus(order, 'CANCELLED', null, {}, 'Cancelled by investor before it was sent')
}

// ── Callbacks (called from src/lib/ondc/handlers.ts) ─────────────────────────────────────────────────────────

const ONDC_ORDER_STATES = new Set(['CREATED', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'COMPLETED'])
const PAYMENT_STATES = new Set(['NOT-PAID', 'PAID', 'FAILED'])

/** Applies one callback (already ACKed) to the order's rows. Returns true when /init should be sent next. */
export async function applyOrderCallback(orderId: ObjectId, action: string, messageId: string | null, r: ReadOrder,
  error: { code?: string; message?: string } | null): Promise<boolean> {
  const db = await appDb()
  const now = new Date()
  const { order, item, fulfillment, payments, forms } = await load(orderId)
  const history: HistoryEntry[] = []
  const meta = { action, message_id: messageId }

  const set: Document = { last_action: action, last_message_id: messageId, updated_at: now }
  if (r.poa_order_id && !order.poa_order_id) set.poa_order_id = r.poa_order_id
  if (r.quote) set.quote = r.quote
  await db.collection('orders').updateOne({ _id: orderId }, { $set: set })

  // Item: POA's ids; on allotment, units and the NAV they were bought at.
  if (r.item) {
    const s: Document = { updated_at: now }
    if (r.item.id) s.poa_item_id = r.item.id
    if (r.item.allocated_units !== null) { s.allocated_units = r.item.allocated_units; s.nav = r.item.nav; s.price = r.item.nav; s.nav_date = now }
    await db.collection('order_items').updateOne({ _id: item._id }, { $set: s })
    if (r.item.allocated_units !== null && item.allocated_units === null) {
      history.push({ object: 'item', object_id: r.item.id, to: 'ALLOTTED', note: `${r.item.allocated_units} units at ₹${r.item.nav}`, ...meta })
    }
  }

  // Fulfillment: POA gives it a new id at on_init; state moves PENDING → INITIATED → SUCCESSFUL / FAILED.
  if (r.fulfillment) {
    const s: Document = { updated_at: now }
    if (r.fulfillment.id) s.poa_fulfillment_id = r.fulfillment.id
    if (r.fulfillment.rta_source_ref) s.rta_source_ref = r.fulfillment.rta_source_ref
    if (r.fulfillment.thresholds.amount_min !== null) s.thresholds = r.fulfillment.thresholds
    if (action === 'on_select') s.folio_options = r.fulfillment.folios
    else if (r.fulfillment.folios[0]) s.folio_number = r.fulfillment.folios[0].number
    if (r.fulfillment.state) {
      s.state = r.fulfillment.state
      if (r.fulfillment.state !== fulfillment.state) history.push({ object: 'fulfillment', object_id: r.fulfillment.id, from: fulfillment.state ?? null, to: r.fulfillment.state, ...meta })
    }
    await db.collection('order_fulfillments').updateOne({ _id: fulfillment._id }, { $set: s })
  }

  // Payments: match by POA's id; a payment without one is our latest attempt; anything else is a new attempt.
  let offeredProblem: string | null = null
  if (action === 'on_select') {
    const offered = r.payments.filter((p) => p.mode).map((p) => `${p.mode}|${p.auth ?? ''}`)
    const wanted = `${payments[0].mode}|${payments[0].auth ?? ''}`
    if (offered.length && !offered.includes(wanted) && !offered.some((o) => o.startsWith(`${payments[0].mode}|`))) {
      offeredProblem = `POA doesn't offer ${payments[0].mode} for this order (offered: ${[...new Set(offered.map((o) => o.split('|')[0]))].join(', ')})`
    }
  } else {
    let attempt = payments[0].attempt ?? 1
    for (const p of r.payments) {
      if (!p.id) continue
      const existing = payments.find((x) => x.poa_payment_id === p.id) ?? payments.find((x) => !x.poa_payment_id)
      const s: Document = { poa_payment_id: p.id, updated_at: now }
      if (p.status && PAYMENT_STATES.has(p.status)) s.status = p.status
      if (p.url) s.url = p.url
      if (p.utr) s.utr = p.utr
      if (p.error) s.error = p.error
      if (existing) {
        await db.collection('order_payments').updateOne({ _id: existing._id }, { $set: s })
        existing.poa_payment_id = p.id
        if (s.status && s.status !== existing.status) history.push({ object: 'payment', object_id: p.id, from: existing.status, to: s.status, note: p.error, ...meta })
      } else {
        attempt += 1
        await db.collection('order_payments').insertOne({
          order_id: orderId, collected_by: 'BPP', type: 'PRE_FULFILLMENT', status: 'NOT-PAID', mode: p.mode, auth: p.auth, amount: p.amount,
          currency: 'INR', url: null, vpa: null, mandate_id: null, mandate_limit: null, bank_account_id: payments[0].bank_account_id ?? null,
          source_bank: payments[0].source_bank ?? null, utr: null, attempt, created_at: now, ...s,
        })
        history.push({ object: 'payment', object_id: p.id, to: (s.status as string) ?? 'NOT-PAID', note: 'New payment attempt', ...meta })
      }
    }
  }

  // Forms (xinput) asked for during /select.
  let formPending = false
  if (r.form) {
    const existing = forms.find((f) => f.form_id === r.form!.id)
    if (!existing) {
      await db.collection('order_forms').insertOne({
        order_id: orderId, form_id: r.form.id, type: null, url: r.form.url, mime_type: r.form.mime_type, required: r.form.required,
        submission_id: null, status: 'PENDING', created_at: now, updated_at: now,
      })
      history.push({ object: 'form', object_id: r.form.id, to: 'PENDING', ...meta })
    } else {
      await db.collection('order_forms').updateOne({ _id: existing._id }, { $set: { url: r.form.url, required: r.form.required, updated_at: now } })
    }
    formPending = r.form.required && !(existing && ['SUBMITTED', 'SUCCESS'].includes(existing.status))
  }

  // Order status.
  const fresh = (await db.collection('orders').findOne({ _id: orderId }))!
  let initNext = false
  if (error) {
    const err = { code: error.code ?? 'poa_error', message: error.message ?? 'POA could not process this step' }
    await setStatus(fresh, ['on_select', 'on_init', 'on_confirm'].includes(action) ? 'FAILED' : fresh.status, action, { error: err }, err.message)
  } else if (action === 'on_select') {
    if (offeredProblem) await setStatus(fresh, 'FAILED', action, { error: { code: 'payment_mode_not_offered', message: offeredProblem } }, offeredProblem)
    else if (formPending) await setStatus(fresh, 'FORMS_PENDING', action)
    else { await setStatus(fresh, 'READY_TO_INIT', action); initNext = true }
  } else if (r.status && ONDC_ORDER_STATES.has(r.status)) {
    await setStatus(fresh, r.status, action)
  }

  await recordHistory(orderId, history)
  return initNext
}

// ── What the screens show ────────────────────────────────────────────────────────────────────────────────────

export type NextStep = 'not_connected' | 'retry' | 'waiting' | 'forms' | 'review' | 'pay' | 'payment_failed' | 'processing' | 'done' | 'failed' | 'cancelled'

function nextStep(order: Document, payment: Document, fulfillment: Document): NextStep {
  switch (order.status) {
    case 'DRAFT': return missingOndcConfig().length ? 'not_connected' : 'retry'
    case 'READY_TO_INIT': return 'retry'
    case 'SELECTING': case 'INITIATING': case 'CONFIRMING': return 'waiting'
    case 'FORMS_PENDING': return 'forms'
    case 'CREATED': return 'review'
    case 'COMPLETED': return 'done'
    case 'CANCELLED': return 'cancelled'
    case 'REJECTED': case 'FAILED': return 'failed'
    case 'ACCEPTED':
      if (['SUCCESSFUL', 'COMPLETED'].includes(fulfillment.state)) return 'done'
      if (['FAILED', 'CANCELLED'].includes(fulfillment.state)) return 'failed'
      if (payment.status === 'PAID') return 'processing'
      if (payment.status === 'FAILED') return 'payment_failed'
      return payment.url ? 'pay' : 'waiting'
    default: return 'waiting'
  }
}

export async function orderView(orderId: ObjectId) {
  const { order, item, fulfillment, payment, forms } = await load(orderId)
  const history = await (await appDb()).collection('order_history').find({ order_id: orderId }).sort({ at: 1, _id: 1 }).toArray()
  const next = nextStep(order, payment, fulfillment)
  return {
    id: order._id.toString(),
    kind: order.kind,
    status: order.status,
    next,
    poa_order_id: order.poa_order_id ?? null,
    created_at: order.created_at,
    updated_at: order.updated_at,
    error: order.error ?? null,
    not_connected: next === 'not_connected' ? missingOndcConfig() : null,
    fund: { isin: item.isin, name: item.name, amc_name: item.amc_name },
    amount: item.selected?.value ?? null,
    quote: order.quote ?? null,
    units: item.allocated_units ?? null,
    nav: item.nav ?? null,
    folio_number: fulfillment.folio_number ?? null,
    folio_options: fulfillment.folio_options ?? [],
    fulfillment_state: fulfillment.state ?? null,
    payment: {
      mode: payment.mode, status: payment.status, url: payment.url ?? null, amount: payment.amount ?? null,
      error: payment.error ?? null, attempt: payment.attempt, utr: payment.utr ?? null,
      bank: payment.source_bank ? `${payment.source_bank.bank_name ?? payment.source_bank.ifsc} XXXX${payment.source_bank.last4}` : null,
    },
    forms: forms.map((f) => ({ id: f.form_id, url: f.url, mime_type: f.mime_type, status: f.status, required: f.required ?? true })),
    history: history.map((h) => ({ object: h.object, from: h.from, to: h.to, action: h.action, note: h.note, at: h.at })),
  }
}
export type OrderView = Awaited<ReturnType<typeof orderView>>

export async function listOrders(userId: ObjectId) {
  const db = await appDb()
  const orders = await db.collection('orders').find({ user_id: userId, parent_order_id: null }).sort({ created_at: -1 }).limit(100).toArray()
  const ids = orders.map((o) => o._id)
  const [items, payments, fulfillments] = await Promise.all([
    db.collection('order_items').find({ order_id: { $in: ids } }).toArray(),
    db.collection('order_payments').find({ order_id: { $in: ids } }).sort({ attempt: -1 }).toArray(),
    db.collection('order_fulfillments').find({ order_id: { $in: ids } }).toArray(),
  ])
  const by = <T extends Document>(rows: T[]) => { const m = new Map<string, T>(); for (const r of rows) if (!m.has(String(r.order_id))) m.set(String(r.order_id), r); return m }
  const itemOf = by(items), payOf = by(payments), ffOf = by(fulfillments)
  return orders.map((o) => {
    const i = itemOf.get(String(o._id)), p = payOf.get(String(o._id)), f = ffOf.get(String(o._id))
    return {
      id: o._id.toString(), kind: o.kind, status: o.status, created_at: o.created_at,
      next: p && f ? nextStep(o, p, f) : 'waiting',
      fund: { isin: i?.isin ?? null, name: i?.name ?? null, amc_name: i?.amc_name ?? null },
      amount: i?.selected?.value ?? null, units: i?.allocated_units ?? null, payment_mode: p?.mode ?? null, payment_status: p?.status ?? null,
    }
  })
}
