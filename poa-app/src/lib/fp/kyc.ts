import type { Document, ObjectId } from 'mongodb'
import { userDataDb } from '../db'
import { fpRaw } from '../finprim'
import { ApiError } from '../http'
import { decide, savePreVerification, type KycNext, type PoaPreVerification } from '../kyc'
import { poa } from '../poa'

// KYC check before a purchase or SIP. FinPrim only checks KYC after the order is accepted, at the AMC, and
// then fails it (failure code pan_kyc_incomplete: "KYC verification of the investor PAN is not completed").
// So we run the same POA readiness check the app uses (POST /poa/pre_verifications,
// https://poa.cybrilla.com/docs/additional-apis/pre-verifications) for the account's investor first.
// Sandbox: only PANs like XXXPX3751X are KYC compliant (https://docs.fintechprimitives.com/identity/kyc-check/#testing).

/** What each readiness code means (POA docs, Readiness hash). */
const READINESS: Record<string, string> = {
  kyc_unavailable: 'No KYC record available for this investor at KRA. A fresh KYC is needed.',
  kyc_onhold: 'KYC on hold at KRA due to data issues. A KYC modification is needed.',
  kyc_rejected: 'KYC submitted earlier was rejected by the KRA. A fresh KYC is needed.',
  kyc_deactivated: 'KYC record has been permanently deactivated. No investments can be accepted.',
  kyc_legacy: 'KYC was done under older rules and does not meet current norms. A KYC modification is needed.',
  kyc_underprocess: 'KYC is under process at KRA. Wait for it to finish.',
  kyc_incomplete: 'KYC is Registered or Verified but incomplete (Aadhaar not linked, or email / phone missing). A KYC modification is needed.',
  unknown: 'KYC non-compliant; the KRA could not tell the exact reason.',
  upstream_error: 'Could not reach the KRA. Try again.',
}
const DETAIL: Record<string, string> = { pan: 'PAN', name: 'Name', date_of_birth: 'Date of birth' }

export type AccountKyc = {
  account: string; profile: string; name: string | null; pan: string | null; user_id: string | null
  verified: boolean; next: KycNext['next']; code: string | null; message: string; checked_at: string
}

const TTL = 10 * 60_000 // one check covers the form and the Create right after it
const cache = new Map<string, { at: number; result: AccountKyc }>()
const maskPan = (p: unknown) => (typeof p === 'string' && p.length === 10 ? `${p.slice(0, 3)}XX****${p.slice(-1)}` : null)

/** The account's investor: our saved copies, else FinPrim. */
async function investorOf(account: string): Promise<{ profile: string; data: Record<string, unknown>; userId: ObjectId | null }> {
  const db = await userDataDb()
  let acc = (await db.collection('investment_accounts').findOne({ fp_id: account }))?.data as Record<string, unknown> | undefined
  if (!acc) {
    const r = await fpRaw('GET', `/v2/mf_investment_accounts/${encodeURIComponent(account)}`)
    if (r.status !== 200) throw new ApiError(404, 'account_not_found', `Investment account ${account} not found`)
    acc = r.data as Record<string, unknown>
  }
  const profile = typeof acc.primary_investor === 'string' ? acc.primary_investor : ''
  if (!profile) throw new ApiError(409, 'no_investor_profile', 'This investment account has no investor profile, so its KYC cannot be checked')
  const saved = await db.collection('investor_profiles').findOne({ fp_id: profile }) as Document | null
  if (saved) return { profile, data: saved.data, userId: saved.user_id ?? null }
  const r = await fpRaw('GET', `/v2/investor_profiles/${encodeURIComponent(profile)}`)
  if (r.status !== 200) throw new ApiError(404, 'profile_not_found', `Investor profile ${profile} not found`)
  return { profile, data: r.data as Record<string, unknown>, userId: null }
}

/** Runs (or reuses, for 10 minutes) the POA readiness check for the investment account's investor. */
export async function kycOfAccount(account: string, fresh = false): Promise<AccountKyc> {
  const hit = cache.get(account)
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.result
  const { profile, data, userId } = await investorOf(account)
  const pan = typeof data.pan === 'string' ? data.pan : ''
  if (!pan) throw new ApiError(409, 'no_pan', 'The investor profile has no PAN, so its KYC cannot be checked')

  let pv = await poa<PoaPreVerification>('POST', '/poa/pre_verifications', {
    userId,
    json: { investor_identifier: pan, pan: { value: pan }, name: { value: data.name }, date_of_birth: { value: data.date_of_birth } },
  })
  // The check runs in the background ("accepted" → "completed"); wait up to ~15 s.
  for (let i = 0; i < 15 && pv.status !== 'completed'; i++) {
    await new Promise((r) => setTimeout(r, 1000))
    pv = await poa<PoaPreVerification>('GET', `/poa/pre_verifications/${pv.id}`, { userId })
  }
  if (userId) await savePreVerification(userId, 'kyc', pv) // the app user's own check history

  const result = decide(pv)
  const code = result.next === 'fix_details' ? Object.entries(result.problems).map(([k, c]) => `${k}: ${c}`).join(', ') : pv.readiness?.code ?? null
  const message = result.next === 'kyc_done' ? 'KYC verified. The investor can invest.'
    : result.next === 'wait_for_check' ? 'The KYC check is still running. Try again in a moment.'
    : result.next === 'fix_details' ? `The investor's details don't match the PAN records (${Object.entries(result.problems).map(([k, c]) => `${DETAIL[k] ?? k}: ${c}`).join(', ')}). Fix the investor profile.`
    : READINESS[pv.readiness?.code ?? ''] ?? `KYC is not verified (${pv.readiness?.code ?? 'no code'}).`
  const out: AccountKyc = {
    account, profile, name: typeof data.name === 'string' ? data.name : null, pan: maskPan(pan), user_id: userId ? String(userId) : null,
    verified: result.next === 'kyc_done', next: result.next, code, message, checked_at: new Date().toISOString(),
  }
  if (pv.status === 'completed') cache.set(account, { at: Date.now(), result: out })
  return out
}
