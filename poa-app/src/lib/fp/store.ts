import { connection } from 'next/server'
import { ObjectId, type Collection, type Document, type Filter, type WithId } from 'mongodb'
import { encrypt } from '../crypto'
import { appDb, userDataDb } from '../db'
import { ApiError } from '../http'
import { consoleOpen } from '../env'
import type { FpResource } from './catalog'

// Saves what FinPrim returns to the app's own calls (onboarding, orders, SIPs, mandates).
// One collection per resource (fp_partners, fp_purchases, …): { fp_id, user_id, resource, state, data, created_at, updated_at, source }.
// Investor details (profiles, contact details, bank accounts, nominees) are kept in poa_user_data, without the fp_ prefix
// (investor_profiles, email_addresses, …); orders, payments and the rest in poa_app as fp_<resource>. bank_accounts is shared with the app: see mergeBankAccount.

const USER_DATA = new Set(['investor_profiles', 'email_addresses', 'phone_numbers', 'addresses', 'related_parties', 'bank_accounts', 'investment_accounts'])
const dbFor = (resource: FpResource) => (USER_DATA.has(resource.collection ?? '') ? userDataDb() : appDb())
/** FinPrim's bank account type → the app's account_type (POA names). */
const ACCOUNT_TYPE: Record<string, string> = { savings: 'savings', current: 'current', nre: 'nre_savings', nro: 'nro_savings' }

/**
 * One document per bank account in bank_accounts, whether the app added it (penny-drop verification) or it was made on
 * FinPrim. A FinPrim account joins the app's document with the same owner, IFSC and last 4 digits. The owner is the
 * given user, else the user of the investor profile it belongs to. The full number is kept only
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

/** The Admin API (/api/admin): off in production unless CONSOLE_EMAIL and CONSOLE_PASSWORD are set (src/proxy.ts asks for that sign-in). Sandbox only. */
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

/** Saves FinPrim objects in the resource's collection. `source` marks who created a new row ("app"; older rows may say
 *  "console", from the FinPrim console removed on 22 Dec 2026). */
export async function saveObjects(resource: FpResource, objects: Record<string, unknown>[], op: string, userId: ObjectId | null,
  source: 'app' = 'app') {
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
