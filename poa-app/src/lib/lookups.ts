import crypto from 'node:crypto'
import type { Document, ObjectId, WithId } from 'mongodb'
import { userDataDb } from './db'
import { decrypt, encrypt } from './crypto'
import { CONSENTS, recordConsent } from './consents'
import { ApiError } from './http'
import { poa } from './poa'
import { isSimulated, simulatedAnswer } from './lookup-sandbox'

// "Fetch my details" (consent boxes on /login): Cybrilla's Lookup APIs, https://poa.cybrilla.com/docs/additional-apis/lookups
//   Customer data  POST /v2/customer_data_lookups  { source_ref_id, name, phone_number, consent }  → GET /v2/customer_data_lookups/:id
//     name, DOB, gender, PAN, Aadhaar last 4, income slab, occupation, addresses, emails (credit bureau)
//   Bank account   POST /v2/bank_account_lookups   { source_ref_id, phone_number, consent }        → GET /v2/bank_account_lookups/:id
//     account holder name, account number, IFSC, type (bank behind the investor's primary UPI ID)
// Cybrilla's rules (it reviews this before go-live): phone verified first (our OTP login); a separate, unticked consent for
// each, with its exact text (src/lib/consents.ts); one lookup of each type per phone number, ever; the investor reviews
// and can edit everything (each sign-up screen only pre-fills); data used only for MF onboarding, encrypted at rest.
// Rows: poa_app.lookups. Cybrilla keeps `data` for 30 minutes after success, so we keep it encrypted (data_enc) and wipe
// it when sign-up finishes (wipeLookupData) or after 7 days. Names, DOB, addresses never reach poa_api_logs (redact).

export type LookupType = 'customer_data' | 'bank_account'
const PATH: Record<LookupType, string> = { customer_data: '/v2/customer_data_lookups', bank_account: '/v2/bank_account_lookups' }
const CONSENT_TYPE = { customer_data: 'customer_data_lookup', bank_account: 'bank_account_lookup' } as const
const REDACT = ['data', 'name']
const KEEP_MS = 7 * 86_400_000

type PoaLookup = { id: string; status: string; data?: Record<string, unknown> | null }
type Row = WithId<Document>

const cols = async () => (await userDataDb()).collection('lookups')
/** Cybrilla's sample shows "success" though its docs list "successful": both count. */
const statusOf = (s: string): 'pending' | 'successful' | 'failed' =>
  s === 'successful' || s === 'success' ? 'successful' : s === 'failed' || s === 'failure' ? 'failed' : 'pending'
const present = (v: unknown) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)

/**
 * The consent's IP as Cybrilla accepts it (it refuses "::1"): IPv6 localhost / IPv4-mapped forms become plain IPv4.
 * Other addresses are sent as they are.
 */
function ipv4(ip: string | null): string {
  if (!ip || ip === '::1') return '127.0.0.1'
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip
}

/**
 * Login (/login): the user ticked one or both consent boxes next to their mobile number. Runs once, for a new user whose
 * phone hasn't been looked up. The bank lookup needs only the phone, so it starts now; the details lookup also needs a
 * name, which comes from the bank lookup's account holder name (startWaitingCustomer) or, failing that, from the KYC
 * screen (POST /api/lookups/customer). Never throws: a lookup problem must not stop the login.
 */
export async function startFromLogin(user: Row, input: { customer: boolean; bank: boolean }, ip: string | null) {
  if (user.lookup_offer || user.kyc_status !== 'NOT_STARTED') return
  const users = (await userDataDb()).collection('users')
  if (!input.customer && !input.bank) {
    await users.updateOne({ _id: user._id }, { $set: { lookup_offer: 'skipped', updated_at: new Date() } })
    return
  }
  if (await (await cols()).countDocuments({ phone_number: user.phone }, { limit: 1 })) return // looked up before (another account)
  const at = new Date()
  const set: Record<string, unknown> = { lookup_offer: 'fetched', updated_at: at }
  if (input.customer) {
    await recordConsent(user._id, CONSENT_TYPE.customer_data, ip, at)
    set.lookup_customer = { consent_at: at, ip, error: null }
  }
  await users.updateOne({ _id: user._id }, { $set: set })
  if (input.bank) {
    await recordConsent(user._id, CONSENT_TYPE.bank_account, ip, at)
    try {
      await startLookup(user, 'bank_account', null, at, ip)
    } catch (e) {
      console.error('bank lookup at login:', (e as Error).message)
      await users.updateOne({ _id: user._id }, { $set: { lookup_bank_error: (e as ApiError).code ?? 'error' } })
    }
  }
  await startWaitingCustomer({ ...user, ...set })
}

/**
 * Starts one lookup (consent already recorded) and saves its row. Cybrilla answers "Partner is not whitelisted for ZTO
 * usage" until it turns the Lookup APIs on for our account; that becomes a plain 503. In the sandbox, test numbers are
 * answered by src/lib/lookup-sandbox.ts instead of Cybrilla.
 */
async function startLookup(user: Row, type: LookupType, name: string | null, consentAt: Date, ip: string | null) {
  const col = await cols()
  if (await col.countDocuments({ phone_number: user.phone, type }, { limit: 1 })) {
    throw new ApiError(409, 'already_looked_up', 'Your details were already fetched for this mobile number')
  }
  const sourceRefId = crypto.randomUUID()
  let res: PoaLookup
  const simulated = isSimulated(user.phone)
  if (simulated) {
    res = { id: `sim_${sourceRefId}`, status: 'pending' }
  } else {
    const consent = { collected_at: consentAt.toISOString().slice(0, 19), text: CONSENTS[CONSENT_TYPE[type]].text, mode: 'checkbox', ip_address: ipv4(ip) }
    const json = type === 'customer_data'
      ? { source_ref_id: sourceRefId, name, phone_number: user.phone, consent }
      : { source_ref_id: sourceRefId, phone_number: user.phone, consent }
    try {
      res = await poa<PoaLookup>('POST', PATH[type], { json, userId: user._id, redact: REDACT })
    } catch (e) {
      const details = (e as ApiError).details as { field?: string }[] | undefined
      if (Array.isArray(details) && details.some((d) => d.field === 'partner')) {
        throw new ApiError(503, 'lookup_unavailable', 'Fetching your details isn\u2019t available right now. Please fill them in yourself.')
      }
      throw e
    }
  }
  const status = statusOf(res.status)
  await col.insertOne({
    user_id: user._id, type, lookup_id: res.id, source_ref_id: sourceRefId, phone_number: user.phone,
    name_sent: type === 'customer_data' ? name : null, status, consent_at: consentAt, created_at: new Date(), updated_at: new Date(),
    ...(simulated ? { simulated: true } : {}), ...storedData(status, res.data),
  })
}

/** The details lookup the user consented to at login, still waiting for a name: started once the bank lookup gives one. */
async function startWaitingCustomer(user: Row) {
  const waiting = user.lookup_customer as { consent_at: Date; ip: string | null; error: string | null } | undefined
  if (!waiting || waiting.error) return
  const col = await cols()
  if (await col.countDocuments({ user_id: user._id, type: 'customer_data' }, { limit: 1 })) return
  const bank = await col.findOne({ user_id: user._id, type: 'bank_account', status: 'successful', data_enc: { $type: 'string' } })
  if (!bank) return
  let name: string | null = null
  try { name = text((JSON.parse(decrypt(bank.data_enc as string)) as Record<string, unknown>).account_holder_name) } catch { /* no name */ }
  if (!name) return
  await startCustomer(user, name)
}

/** Starts the waiting details lookup with this name. A failure is kept on the user so the screens move on. */
export async function startCustomer(user: Row, name: string) {
  const waiting = user.lookup_customer as { consent_at: Date; ip: string | null } | undefined
  if (!waiting) throw new ApiError(409, 'no_consent', 'You didn\u2019t ask us to fetch your details')
  try {
    await startLookup(user, 'customer_data', name, waiting.consent_at, waiting.ip)
  } catch (e) {
    // Two screens checking at once can both try to start it: the second hits the unique index and is ignored.
    if ((e as { code?: unknown }).code === 11000) return
    await (await userDataDb()).collection('users').updateOne({ _id: user._id }, { $set: { 'lookup_customer.error': (e as ApiError).code ?? 'error' } })
    throw e
  }
}

/** "Fill in myself" on the KYC screen's name question: the waiting details lookup is dropped. */
export async function dropWaitingCustomer(user: Row) {
  if (user.lookup_customer) {
    await (await userDataDb()).collection('users').updateOne({ _id: user._id }, { $set: { 'lookup_customer.error': 'skipped', updated_at: new Date() } })
  }
}

/** What goes on the row for a lookup's answer: the data encrypted, and which fields came back (names only). */
function storedData(status: string, data: Record<string, unknown> | null | undefined) {
  if (status !== 'successful' || !data) return { data_enc: null, fields_found: [], completed_at: status === 'pending' ? null : new Date() }
  return { data_enc: encrypt(JSON.stringify(data)), fields_found: Object.keys(data).filter((k) => present(data[k])), completed_at: new Date() }
}

/** Asks Cybrilla again about the user's pending lookups and saves any answer. */
export async function refreshLookups(user: Row) {
  const col = await cols()
  for (const row of await col.find({ user_id: user._id, status: 'pending' }).toArray()) {
    const res = row.simulated
      ? simulatedAnswer(row.type as LookupType, row.phone_number as string, row.name_sent as string | null)
      : await poa<PoaLookup>('GET', `${PATH[row.type as LookupType]}/${row.lookup_id}`, { userId: user._id, redact: REDACT })
    const status = statusOf(res.status)
    if (status !== 'pending') await col.updateOne({ _id: row._id }, { $set: { status, ...storedData(status, res.data), updated_at: new Date() } })
  }
  try { await startWaitingCustomer(user) } catch (e) { console.error('details lookup:', (e as Error).message) }
}

/** Removes the fetched details (kept: that a lookup happened, its status and which fields came back). */
export async function wipeLookupData(userId: ObjectId) {
  await (await cols()).updateMany({ user_id: userId, data_enc: { $type: 'string' } }, { $set: { data_enc: null, wiped_at: new Date(), updated_at: new Date() } })
}

/** The user's lookups for the screens: status of each, and whether the offer was answered. */
export async function lookupState(user: Row) {
  const rows = await (await cols()).find({ user_id: user._id }).toArray()
  const view = (type: LookupType) => {
    const r = rows.find((x) => x.type === type)
    return r ? { status: r.status as string, fields_found: (r.fields_found ?? []) as string[] } : null
  }
  const bank = view('bank_account')
  let customer = view('customer_data')
  const waiting = user.lookup_customer as { error: string | null } | undefined
  if (!customer && waiting?.error) customer = { status: 'failed', fields_found: [] }
  // Consented at login, but the bank lookup gave no name (not ticked, failed or nothing found): the KYC screen asks for it.
  const needs_name = Boolean(waiting && !customer && bank?.status !== 'pending')
  return { offer: (user.lookup_offer ?? null) as 'fetched' | 'skipped' | null, customer, bank, needs_name }
}

// ── Mapping to the app's own fields ─────────────────────────────────────────────────────────────────────────────────
// Cybrilla's gender / occupation / income_slab values are the same as the options on the sign-up screens
// (src/app/onboarding/page.tsx); anything else is dropped rather than guessed.
const GENDER = new Set(['male', 'female', 'transgender'])
const OCCUPATION = new Set(['business', 'professional', 'retired', 'house_wife', 'student', 'public_sector_service', 'private_sector_service',
  'government_service', 'others', 'agriculture', 'doctor', 'forex_dealer', 'service'])
const INCOME = new Set(['upto_1lakh', 'above_1lakh_upto_5lakh', 'above_5lakh_upto_10lakh', 'above_10lakh_upto_25lakh', 'above_25lakh_upto_1cr', 'above_1cr'])
// The bank screen's account types (savings / current; NRE / NRO accounts aren't offered). Others are left for the user.
const ACCOUNT_TYPE: Record<string, string> = { savings: 'savings', current: 'current' }

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const oneOf = (set: Set<string>, v: unknown) => { const t = text(v)?.toLowerCase() ?? null; return t && set.has(t) ? t : null }
/** The entry reported most recently (Cybrilla lists several addresses / emails, each with a reported_date). */
const latest = <T extends { reported_date?: string }>(list: unknown): T | null =>
  Array.isArray(list) && list.length ? [...(list as T[])].sort((a, b) => String(b.reported_date ?? '').localeCompare(String(a.reported_date ?? '')))[0] : null

/** An address line split at spaces into up to three lines of at most 100 characters (the address screen's limit). */
function splitLine(line: string): [string, string, string] {
  const out = ['', '', '']
  let i = 0
  for (const word of line.replace(/\s+/g, ' ').trim().split(' ')) {
    if (out[i] && (out[i] + ' ' + word).length > 100) i++
    if (i > 2) break
    out[i] = out[i] ? `${out[i]} ${word}` : word.slice(0, 100)
  }
  return out as [string, string, string]
}

export type LookupPrefill = {
  kyc?: { pan: string | null; name: string | null; date_of_birth: string | null; email: string | null }
  details?: { gender: string | null; occupation: string | null; income_slab: string | null; email: string | null }
  address?: { line1: string; line2: string; line3: string; postal_code: string | null }
  bank?: { account_number: string | null; ifsc_code: string | null; account_type: string | null; account_holder_name: string | null }
}

/** The fetched details mapped to each sign-up screen's fields. Empty once wiped; data older than 7 days is wiped here. */
export async function lookupPrefill(user: Row): Promise<LookupPrefill> {
  const rows = await (await cols()).find({ user_id: user._id, status: 'successful', data_enc: { $type: 'string' } }).toArray()
  if (rows.some((r) => r.completed_at && Date.now() - (r.completed_at as Date).getTime() > KEEP_MS)) {
    await wipeLookupData(user._id)
    return {}
  }
  const out: LookupPrefill = {}
  for (const r of rows) {
    let d: Record<string, unknown>
    try { d = JSON.parse(decrypt(r.data_enc as string)) } catch { continue }
    if (r.type === 'customer_data') {
      const pan = text(d.pan)?.toUpperCase() ?? null
      const email = text(latest<{ email?: string; reported_date?: string }>(d.email_addresses)?.email)
      const dob = text(d.date_of_birth)
      out.kyc = {
        pan: pan && /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan) ? pan : null, name: text(d.name),
        date_of_birth: dob && /^\d{4}-\d{2}-\d{2}$/.test(dob) ? dob : null, email,
      }
      out.details = { gender: oneOf(GENDER, d.gender), occupation: oneOf(OCCUPATION, d.occupation), income_slab: oneOf(INCOME, d.income_slab), email }
      const addr = latest<{ line?: string; pincode?: string; reported_date?: string }>(d.addresses)
      if (text(addr?.line)) {
        const [line1, line2, line3] = splitLine(addr!.line!)
        const pin = text(addr?.pincode)
        out.address = { line1, line2, line3, postal_code: pin && /^\d{6}$/.test(pin) ? pin : null }
      }
    } else {
      const ifsc = text(d.ifsc_code)?.toUpperCase() ?? null
      const acc = text(d.account_number)
      out.bank = {
        account_number: acc && /^\d{9,18}$/.test(acc) ? acc : null, ifsc_code: ifsc && /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc) ? ifsc : null,
        account_type: ACCOUNT_TYPE[text(d.type)?.toLowerCase() ?? ''] ?? null, account_holder_name: text(d.account_holder_name),
      }
    }
  }
  return out
}
