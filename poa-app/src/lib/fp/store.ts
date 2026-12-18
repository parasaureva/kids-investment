import { connection } from 'next/server'
import { ObjectId, type Collection, type Document, type Filter, type WithId } from 'mongodb'
import { encrypt } from '../crypto'
import { appDb, userDataDb } from '../db'
import { ApiError } from '../http'
import { consoleOpen } from '../env'
import type { FpResource } from './catalog'

// Saves what FinPrim returns, so the console can show "Saved in our DB" next to FinPrim's own copy.
// One collection per resource (fp_partners, fp_purchases, …): { fp_id, user_id, resource, state, data, created_at, updated_at, source }.
// Investor details (profiles, contact details, bank accounts, nominees) are kept in poa_user_data, without the fp_ prefix
// (investor_profiles, email_addresses, …); orders, payments and the rest in poa_app as fp_<resource>. bank_accounts is shared with the app: see mergeBankAccount.

const USER_DATA = new Set(['investor_profiles', 'email_addresses', 'phone_numbers', 'addresses', 'related_parties', 'bank_accounts', 'investment_accounts'])
const dbFor = (resource: FpResource) => (USER_DATA.has(resource.collection ?? '') ? userDataDb() : appDb())
/** FinPrim's bank account type → the app's account_type (POA names). */
const ACCOUNT_TYPE: Record<string, string> = { savings: 'savings', current: 'current', nre: 'nre_savings', nro: 'nro_savings' }

/**
 * One document per bank account in bank_accounts, whether the app added it (penny-drop verification) or the console made it
 * on FinPrim. A FinPrim account joins the app's document with the same owner, IFSC and last 4 digits. The owner is the
 * console's "Acting for" user, else the user of the investor profile it belongs to. The full number is kept only
 * encrypted (account_number_encrypted); FinPrim's copy in `data` keeps a masked number. `profile` is the investor profile
 * (invp_…) the account belongs to (FinPrim's own field name), kept at the top so an investor's accounts can be looked up.
 */
async function mergeBankAccount(col: Collection, data: Record<string, unknown>, before: WithId<Document> | null, userId: ObjectId | null) {
  const number = typeof data.account_number === 'string' ? data.account_number : ''
  const last4 = number.slice(-4)
  const profile = typeof data.profile === 'string'
    ? await (await userDataDb()).collection('investor_profiles').findOne({ fp_id: data.profile }, { projection: { user_id: 1 } }) : null
  const owner: ObjectId | null = userId ?? before?.user_id ?? profile?.user_id ?? null
  let target = before
  if (!target && owner && last4 && typeof data.ifsc_code === 'string') {
    target = await col.findOne({ user_id: owner, ifsc_code: data.ifsc_code, account_number_last4: last4, fp_id: { $exists: false } })
  }
  const set: Record<string, unknown> = { user_id: owner, profile: typeof data.profile === 'string' ? data.profile : target?.profile ?? null }
  if (/^\d+$/.test(number)) {
    if (!target?.account_number_encrypted) set.account_number_encrypted = encrypt(number)
    data = { ...data, account_number: `${'X'.repeat(number.length - 4)}${last4}` }
  }
  if (last4 && !target?.account_number_last4) set.account_number_last4 = last4
  if (data.ifsc_code && !target?.ifsc_code) set.ifsc_code = data.ifsc_code
  if (data.bank_name && !target?.bank_name) set.bank_name = data.bank_name
  if (typeof data.type === 'string' && ACCOUNT_TYPE[data.type] && !target?.account_type) set.account_type = ACCOUNT_TYPE[data.type]
  const match: Filter<Document> = target ? { _id: target._id } : { fp_id: String(data.id) }
  return { data, set, before: target, match }
}

/** The console is a development tool: it can read and change any investor in the FinPrim tenant. */
/** The console's API: off in production unless CONSOLE_PASSWORD is set (src/proxy.ts asks for it). Sandbox only. */
// connection(): decide per request, not once at build time (cacheComponents would otherwise prerender a GET route
// with the build's settings, where CONSOLE_PASSWORD isn't set).
export async function consoleGuard() {
  await connection()
  if (!consoleOpen()) throw new ApiError(404, 'not_found', 'Not found')
}

const get = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), o)

/** The FinPrim objects inside a response: a list's items, a batch's data, or the object itself. */
export function objectsIn(data: unknown): Record<string, unknown>[] {
  if (!data || typeof data !== 'object') return []
  if (Array.isArray(data)) return data.filter((x) => x && typeof x === 'object') as Record<string, unknown>[]
  const d = data as Record<string, unknown>
  if (Array.isArray(d.data)) return objectsIn(d.data)
  return d.id !== undefined || d.old_id !== undefined ? [d] : []
}

/** Saves FinPrim objects in the resource's collection. `source` says who created a new row: the console or the investor app. */
export async function saveObjects(resource: FpResource, objects: Record<string, unknown>[], op: string, userId: ObjectId | null,
  source: 'console' | 'app' = 'console') {
  if (!resource.collection || !objects.length) return []
  const col = (await dbFor(resource)).collection(resource.collection)
  const now = new Date()
  const saved: string[] = []
  for (const obj of objects) {
    const id = obj.id ?? obj.old_id
    if (id === undefined || id === null) continue
    const fpId = String(id)
    let before = await col.findOne({ fp_id: fpId })
    let data: Record<string, unknown> = { ...(before?.data ?? {}), ...obj }
    let match: Filter<Document> = { fp_id: fpId }
    let extra: Record<string, unknown> = userId || !before ? { user_id: userId ?? before?.user_id ?? null } : {}
    if (resource.collection === 'bank_accounts') ({ data, set: extra, before, match } = await mergeBankAccount(col, data, before, userId))
    const state = resource.statusField ? (get(data, resource.statusField) as string | undefined) ?? null : null
    await col.updateOne(match, {
      $set: { fp_id: fpId, data, state, resource: resource.key, updated_at: now, ...extra },
      $setOnInsert: { created_at: now, source },
    }, { upsert: true })
    // A new investor profile for a user: link that user's bank accounts that have no profile yet.
    if (resource.collection === 'investor_profiles' && (userId ?? before?.user_id)) {
      await (await userDataDb()).collection('bank_accounts').updateMany(
        { user_id: userId ?? before?.user_id, profile: { $in: [null] } }, { $set: { profile: fpId, updated_at: now } })
    }
    saved.push(fpId)
  }
  return saved
}

/** Every bank account of one investor profile (added in the app or made on FinPrim), with the number masked. */
export async function bankAccountsOfProfile(profile: string) {
  const rows = await (await userDataDb()).collection('bank_accounts').find({ profile }).sort({ is_default: -1, updated_at: -1 }).toArray()
  return rows.map((a) => ({
    _id: a._id.toString(), profile: a.profile, user_id: a.user_id?.toString() ?? null, id: a.fp_id ?? null, old_id: a.data?.old_id ?? null,
    bank_name: a.bank_name ?? a.data?.bank_name ?? null, account_number: `XXXX${a.account_number_last4}`, ifsc_code: a.ifsc_code,
    account_type: a.account_type ?? null, primary_account_holder_name: a.data?.primary_account_holder_name ?? null,
    verification_status: a.verification_status ?? null, is_default: a.is_default ?? false, on_finprim: Boolean(a.fp_id),
  }))
}

export async function savedRows(resource: FpResource, userId: ObjectId | null) {
  if (!resource.collection) return []
  const rows = await (await dbFor(resource)).collection(resource.collection)
    .find({ fp_id: { $exists: true }, ...(userId ? { user_id: userId } : {}) }).sort({ updated_at: -1 }).limit(500).toArray()
  return rows.map((r) => ({ ...r.data, _saved: { fp_id: r.fp_id, user_id: r.user_id?.toString() ?? null, created_at: r.created_at, updated_at: r.updated_at } }))
}

export async function savedOne(resource: FpResource, fpId: string) {
  if (!resource.collection) return null
  const r = await (await dbFor(resource)).collection(resource.collection).findOne({ fp_id: fpId })
  return r ? { ...r.data, _saved: { fp_id: r.fp_id, user_id: r.user_id?.toString() ?? null, created_at: r.created_at, updated_at: r.updated_at } } : null
}

/** Adds the ONDC gateway to an order / plan body (and to each item of a batch) when missing. */
export function withGateway(body: Record<string, unknown>): Record<string, unknown> {
  const one = (o: Record<string, unknown>) => (o.gateway ? o : { ...o, gateway: 'ondc' })
  for (const key of ['mf_purchases', 'mf_purchase_plans']) {
    if (Array.isArray(body[key])) return { ...body, [key]: (body[key] as Record<string, unknown>[]).map(one) }
  }
  return one(body)
}

export const toObjectId = (v: unknown) => (typeof v === 'string' && ObjectId.isValid(v) ? new ObjectId(v) : null)
