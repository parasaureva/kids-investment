import type { ObjectId, WithId, Document } from 'mongodb'
import { userDataDb } from './db'
import { env } from './env'
import { ApiError } from './http'
import { mask, poa } from './poa'

// POA objects (only the fields we read).
// https://poa.cybrilla.com/docs/additional-apis/pre-verifications#pre-verification-object-parameters
type Check = { status?: 'verified' | 'failed'; code?: string | null; reason?: string | null; value?: unknown }
export type PoaPreVerification = {
  id: string
  status: 'accepted' | 'completed'
  readiness?: Check | null
  pan?: Check | null
  name?: Check | null
  date_of_birth?: Check | null
  bank_accounts?: (Check & { value?: { account_number?: string; ifsc_code?: string; account_type?: string } })[] | null
  completed_at?: string | null
}
// https://poa.cybrilla.com/docs/additional-apis/kyc-forms#kyc-form-object-parameters
export type PoaKycForm = {
  id: string
  type: 'fresh' | 'modify'
  status: 'under_review' | 'created' | 'awaiting_esign' | 'awaiting_submission' | 'submitted' | 'failed' | 'expired'
  reason?: string | null
  signature_provided?: boolean | null
  proof_details?: { fetch_url?: string | null; status?: 'pending' | 'fetched' | 'failed' | null } | null
  esign_details?: { esign_url?: string | null; status?: 'pending' | 'successful' | null } | null
  requirements?: { fields_needed?: string[] } | null
}

const STAGE_ORDER = ['PHONE_VERIFIED', 'KYC_STARTED', 'KYC_SUBMITTED', 'KYC_VERIFIED', 'READY']
/** Moves the stage forward only, never back (a re-check must not undo READY). */
export function advanceStage(current: string, next: string) {
  return STAGE_ORDER.indexOf(next) > STAGE_ORDER.indexOf(current) ? next : current
}

const checkOf = (c?: Check | null) => (c ? { status: c.status ?? null, code: c.code ?? null, reason: c.reason ?? null } : null)

/** Saves/updates a POA pre-verification in `pre_verifications` (PAN, account numbers masked in poa_object). */
export async function savePreVerification(userId: ObjectId, purpose: 'kyc' | 'bank', pv: PoaPreVerification, bankAccountId: ObjectId | null = null) {
  const now = new Date()
  await (await userDataDb()).collection('pre_verifications').updateOne(
    { pre_verification_id: pv.id },
    {
      $set: {
        status: pv.status,
        readiness: checkOf(pv.readiness), pan: checkOf(pv.pan), name: checkOf(pv.name), date_of_birth: checkOf(pv.date_of_birth),
        bank_accounts: pv.bank_accounts?.map((b) => ({
          account_number_last4: b.value?.account_number?.slice(-4) ?? null, ifsc_code: b.value?.ifsc_code ?? null,
          account_type: b.value?.account_type ?? null, ...checkOf(b),
        })) ?? null,
        poa_object: mask(pv) as Document,
        completed_at: pv.completed_at ? new Date(pv.completed_at) : null,
        updated_at: now,
      },
      $setOnInsert: { user_id: userId, pre_verification_id: pv.id, purpose, bank_account_id: bankAccountId, created_at: now },
    },
    { upsert: true },
  )
}

// What the app should do next, from the readiness result.
// Form type per https://poa.cybrilla.com/docs/additional-apis/kyc-forms#note-on-kyc-form-reviewing-the-investors-eligibility
export type KycNext =
  | { next: 'wait_for_check' }
  | { next: 'kyc_done' }
  | { next: 'fix_details'; problems: Record<string, string | null> }
  | { next: 'kyc_form'; kyc_form_type: 'fresh' | 'modify' }
  | { next: 'wait_for_kra' }
  | { next: 'retry_later' }
  | { next: 'contact_support'; code: string | null }

export function decide(pv: PoaPreVerification): KycNext {
  if (pv.status !== 'completed') return { next: 'wait_for_check' }
  const problems: Record<string, string | null> = {}
  for (const k of ['pan', 'name', 'date_of_birth'] as const) {
    if (pv[k]?.status === 'failed') problems[k] = pv[k]?.code ?? 'failed'
  }
  if (Object.keys(problems).length) {
    if (Object.values(problems).every((c) => c === 'upstream_error')) return { next: 'retry_later' }
    return { next: 'fix_details', problems }
  }
  const r = pv.readiness
  if (r?.status === 'verified') return { next: 'kyc_done' }
  switch (r?.code) {
    case 'kyc_unavailable': return { next: 'kyc_form', kyc_form_type: 'fresh' }
    case 'kyc_onhold':
    case 'kyc_incomplete':
    case 'kyc_legacy': return { next: 'kyc_form', kyc_form_type: 'modify' }
    case 'kyc_underprocess': return { next: 'wait_for_kra' }
    case 'upstream_error': return { next: 'retry_later' }
    default: return { next: 'contact_support', code: r?.code ?? null } // kyc_rejected, kyc_deactivated, unknown
  }
}

const KYC_STATUS: Record<KycNext['next'], string> = {
  wait_for_check: 'CHECKING', kyc_done: 'VERIFIED', fix_details: 'NOT_STARTED', kyc_form: 'NOT_COMPLIANT',
  wait_for_kra: 'SUBMITTED', retry_later: 'CHECKING', contact_support: 'BLOCKED',
}

/** Starts a KYC readiness + PAN/name/DOB check. POST /poa/pre_verifications */
export async function startKycCheck(user: WithId<Document>) {
  const pv = await poa<PoaPreVerification>('POST', '/poa/pre_verifications', {
    userId: user._id,
    json: {
      investor_identifier: user.pan,
      pan: { value: user.pan },
      name: { value: user.name },
      date_of_birth: { value: user.date_of_birth },
    },
  })
  await savePreVerification(user._id, 'kyc', pv)
  await (await userDataDb()).collection('users').updateOne({ _id: user._id }, {
    $set: { latest_pre_verification_id: pv.id, kyc_status: 'CHECKING', updated_at: new Date() },
  })
  return pv
}

/** Fetches the latest KYC check from POA, saves it and updates the user. GET /poa/pre_verifications/:id */
export async function refreshKycCheck(user: WithId<Document>) {
  if (!user.latest_pre_verification_id) throw new ApiError(409, 'kyc_not_started', 'Start KYC first')
  const pv = await poa<PoaPreVerification>('GET', `/poa/pre_verifications/${user.latest_pre_verification_id}`, { userId: user._id })
  await savePreVerification(user._id, 'kyc', pv)
  const result = decide(pv)
  const set: Record<string, unknown> = {
    kyc_status: KYC_STATUS[result.next], kyc_readiness_code: pv.readiness?.code ?? null, updated_at: new Date(),
  }
  if (result.next === 'kyc_done') set.onboarding_stage = advanceStage(user.onboarding_stage, 'KYC_VERIFIED')
  if (result.next === 'wait_for_kra') set.onboarding_stage = advanceStage(user.onboarding_stage, 'KYC_SUBMITTED')
  await (await userDataDb()).collection('users').updateOne({ _id: user._id }, { $set: set })
  return { pre_verification: { id: pv.id, status: pv.status, readiness: checkOf(pv.readiness) }, ...result }
}

export const kycCallbackUrls = () => ({
  proof_details_callback_url: `${env('APP_BASE_URL').replace(/\/$/, '')}/api/kyc/callback/proof`,
  esign_callback_url: `${env('APP_BASE_URL').replace(/\/$/, '')}/api/kyc/callback/esign`,
})

/** Saves the POA kyc_form into `kyc_details` and moves the user on when it is submitted. */
export async function saveKycForm(user: WithId<Document>, form: PoaKycForm, sentFields?: Record<string, unknown>) {
  const now = new Date()
  await (await userDataDb()).collection('kyc_details').updateOne(
    { kyc_form_id: form.id },
    {
      $set: {
        status: form.status, reason: form.reason ?? null,
        fields_needed: form.requirements?.fields_needed ?? [],
        proof_fetch_url: form.proof_details?.fetch_url ?? null, proof_fetch_status: form.proof_details?.status ?? null,
        esign_url: form.esign_details?.esign_url ?? null, esign_status: form.esign_details?.status ?? null,
        signature_provided: form.signature_provided ?? null,
        poa_object: mask(form) as Document,
        updated_at: now,
        ...(sentFields ? Object.fromEntries(Object.entries(sentFields).map(([k, v]) => [`form.${k}`, v])) : {}),
      },
      $setOnInsert: { user_id: user._id, kyc_form_id: form.id, type: form.type, created_at: now, ...(sentFields ? {} : { form: {} }) },
    },
    { upsert: true },
  )
  const set: Record<string, unknown> = { latest_kyc_form_id: form.id, updated_at: now }
  if (form.status === 'submitted') {
    set.kyc_status = 'SUBMITTED'
    set.onboarding_stage = advanceStage(user.onboarding_stage, 'KYC_SUBMITTED')
  } else if (form.status === 'failed' || form.status === 'expired') {
    set.kyc_status = 'NOT_COMPLIANT'
  } else {
    set.kyc_status = 'FORM_IN_PROGRESS'
  }
  await (await userDataDb()).collection('users').updateOne({ _id: user._id }, { $set: set })
}

/** Public view of a kyc_details row: what the app needs to show the next screen. */
export function kycFormView(form: PoaKycForm) {
  return {
    kyc_form_id: form.id, type: form.type, status: form.status, reason: form.reason ?? null,
    fields_needed: form.requirements?.fields_needed ?? [],
    digilocker: { url: form.proof_details?.fetch_url ?? null, status: form.proof_details?.status ?? null },
    esign: { url: form.esign_details?.esign_url ?? null, status: form.esign_details?.status ?? null },
    signature_provided: form.signature_provided ?? false,
  }
}
