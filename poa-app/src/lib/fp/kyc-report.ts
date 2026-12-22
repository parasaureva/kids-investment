import type { Document, Filter, WithId } from 'mongodb'
import { userDataDb } from '../db'
import { poa } from '../poa'
import { refreshKycCheck, saveKycForm, type PoaKycForm } from '../kyc'

// KYC report: one row per app user who has started KYC, built from what the app stored while the user went through
// KYC on POA (no POA or FinPrim endpoint returns a KYC report):
//   users             PAN, name, DOB, email, phone, onboarding stage, KYC status
//   pre_verifications the latest KYC check (POST/GET /poa/pre_verifications): readiness + PAN / name / DOB checks
//                     https://poa.cybrilla.com/docs/additional-apis/pre-verifications#readiness-hash
//   kyc_details       the latest KYC form (POST/PATCH/GET /poa/kyc_forms): status, DigiLocker, e-sign, the answers sent
//                     https://poa.cybrilla.com/docs/additional-apis/kyc-forms#kyc-form-object-parameters
//   bank_accounts     whether a bank account is verified
// It answers in FinPrim's report shape ({ data: { columns, rows }, filter_by }) so Admin → Reports saves and shows it
// like the "Other Reports" (src/lib/fp/reports.ts). With refresh_from_poa, KYC checks and forms still in progress
// are fetched from POA first (at most REFRESH_LIMIT of each), so the rows show POA's latest status.

/** Column names in report order. All stored as text (or null) so the saved collection's validator stays simple. */
export const KYC_REPORT_COLUMNS = [
  'user_id', 'phone', 'pan', 'name', 'date_of_birth', 'email', 'onboarding_stage', 'kyc_status',
  'readiness_status', 'readiness_code', 'readiness_reason', 'pan_check', 'name_check', 'date_of_birth_check',
  'pre_verification_id', 'pre_verification_status', 'checked_at',
  'kyc_form_id', 'kyc_form_type', 'kyc_form_status', 'kyc_form_reason', 'fields_needed',
  'digilocker_status', 'esign_status', 'signature_provided',
  'residential_status', 'gender', 'marital_status', 'father_name', 'spouse_name', 'occupation_type', 'income_slab',
  'pep_details', 'country_of_birth', 'place_of_birth', 'nationality_country', 'citizenship_countries',
  'tax_residency_other_than_india', 'aadhaar_last4',
  'bank_account_verified', 'user_created_at', 'kyc_form_updated_at',
] as const

const REFRESH_LIMIT = 25
const OPEN_FORM = ['under_review', 'created', 'awaiting_esign', 'awaiting_submission']

type Filters = {
  pan?: string; phone?: string; kyc_status?: string; kyc_form_status?: string
  created_from?: string; created_to?: string; refresh_from_poa?: boolean
}
type Check = { status?: string | null; code?: string | null; reason?: string | null } | null | undefined

const text = (v: unknown): string | null => (v === undefined || v === null || v === '' ? null : String(v))
const yesNo = (v: unknown) => (v === true ? 'yes' : v === false ? 'no' : null)
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : text(v))
const checkText = (c: Check) => (c?.status ? `${c.status}${c.code ? ` (${c.code})` : ''}` : null)
const day = (s: string | undefined, end = false) => {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const d = new Date(`${s}T00:00:00+05:30`)
  return end ? new Date(d.getTime() + 24 * 60 * 60 * 1000) : d
}

/** Users in the report: everyone who has started KYC (has a PAN or a KYC status past NOT_STARTED), filtered. */
function userFilter(f: Filters): Filter<Document> {
  const q: Filter<Document> = { $or: [{ pan: { $type: 'string' } }, { kyc_status: { $ne: 'NOT_STARTED' } }] }
  if (f.pan) q.pan = f.pan.trim().toUpperCase()
  if (f.phone) q.phone = f.phone.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '')
  if (f.kyc_status) q.kyc_status = f.kyc_status
  const from = day(f.created_from), to = day(f.created_to, true)
  if (from || to) q.created_at = { ...(from ? { $gte: from } : {}), ...(to ? { $lt: to } : {}) }
  return q
}

/** Brings checks and forms still in progress up to date from POA, the same way the app's KYC screens do. */
async function refreshFromPoa(users: WithId<Document>[]) {
  const result = { checks_refreshed: 0, forms_refreshed: 0, failed: [] as string[] }

  const pvIds = users.map((u) => u.latest_pre_verification_id).filter(Boolean)
  const openChecks = new Set((await (await userDataDb()).collection('pre_verifications')
    .find({ pre_verification_id: { $in: pvIds }, status: 'accepted' }, { projection: { pre_verification_id: 1 } }).toArray())
    .map((p) => p.pre_verification_id as string))
  for (const u of users.filter((x) => openChecks.has(x.latest_pre_verification_id)).slice(0, REFRESH_LIMIT)) {
    try { await refreshKycCheck(u); result.checks_refreshed++ } catch { result.failed.push(`check ${u.latest_pre_verification_id}`) }
  }

  const formIds = users.map((u) => u.latest_kyc_form_id).filter(Boolean)
  const openForms = new Set((await (await userDataDb()).collection('kyc_details')
    .find({ kyc_form_id: { $in: formIds }, status: { $in: OPEN_FORM } }, { projection: { kyc_form_id: 1 } }).toArray())
    .map((k) => k.kyc_form_id as string))
  for (const u of users.filter((x) => openForms.has(x.latest_kyc_form_id)).slice(0, REFRESH_LIMIT)) {
    // Read the user again: refreshKycCheck above may have moved their stage on.
    const fresh = (await (await userDataDb()).collection('users').findOne({ _id: u._id })) ?? u
    try {
      const form = await poa<PoaKycForm>('GET', `/poa/kyc_forms/${u.latest_kyc_form_id}`, { userId: u._id })
      await saveKycForm(fresh, form)
      result.forms_refreshed++
    } catch { result.failed.push(`form ${u.latest_kyc_form_id}`) }
  }
  return result
}

/** Builds the KYC report from the app's tables, in FinPrim's report shape. */
export async function runKycReport(filters: Filters) {
  const q = userFilter(filters)
  let users = await (await userDataDb()).collection('users').find(q).sort({ created_at: -1 }).limit(2000).toArray()

  const refresh = filters.refresh_from_poa ? await refreshFromPoa(users) : null
  if (refresh) users = await (await userDataDb()).collection('users').find(q).sort({ created_at: -1 }).limit(2000).toArray()

  const ids = users.map((u) => u._id)
  const [checks, forms, banks] = await Promise.all([
    (await userDataDb()).collection('pre_verifications').find({ user_id: { $in: ids }, purpose: 'kyc' }, { projection: { poa_object: 0 } }).sort({ created_at: -1 }).toArray(),
    (await userDataDb()).collection('kyc_details').find({ user_id: { $in: ids } }, { projection: { poa_object: 0 } }).sort({ created_at: -1 }).toArray(),
    (await userDataDb()).collection('bank_accounts').find({ user_id: { $in: ids } }, { projection: { user_id: 1, verification_status: 1 } }).toArray(),
  ])
  // The latest of each per user (rows are sorted newest first, so the first one seen wins).
  const latest = <T extends Document>(rows: T[]) => {
    const m = new Map<string, T>()
    for (const r of rows) if (!m.has(String(r.user_id))) m.set(String(r.user_id), r)
    return m
  }
  const checkOf = latest(checks), formOf = latest(forms)
  const verifiedBank = new Set(banks.filter((b) => b.verification_status === 'verified').map((b) => String(b.user_id)))
  const hasBank = new Set(banks.map((b) => String(b.user_id)))

  const rows = users.flatMap((u) => {
    const id = String(u._id)
    const pv = checkOf.get(id), kf = formOf.get(id)
    const answers = (kf?.form ?? {}) as Record<string, unknown>
    if (filters.kyc_form_status && kf?.status !== filters.kyc_form_status) return []
    const row: Record<(typeof KYC_REPORT_COLUMNS)[number], string | null> = {
      user_id: id, phone: text(u.phone), pan: text(u.pan), name: text(u.name), date_of_birth: text(u.date_of_birth), email: text(u.email),
      onboarding_stage: text(u.onboarding_stage), kyc_status: text(u.kyc_status),
      readiness_status: text((pv?.readiness as Check)?.status), readiness_code: text((pv?.readiness as Check)?.code),
      readiness_reason: text((pv?.readiness as Check)?.reason),
      pan_check: checkText(pv?.pan as Check), name_check: checkText(pv?.name as Check), date_of_birth_check: checkText(pv?.date_of_birth as Check),
      pre_verification_id: text(pv?.pre_verification_id), pre_verification_status: text(pv?.status), checked_at: iso(pv?.completed_at ?? pv?.updated_at),
      kyc_form_id: text(kf?.kyc_form_id), kyc_form_type: text(kf?.type), kyc_form_status: text(kf?.status), kyc_form_reason: text(kf?.reason),
      fields_needed: Array.isArray(kf?.fields_needed) && kf.fields_needed.length ? kf.fields_needed.join(', ') : null,
      digilocker_status: text(kf?.proof_fetch_status), esign_status: text(kf?.esign_status), signature_provided: yesNo(kf?.signature_provided),
      residential_status: text(answers.residential_status), gender: text(answers.gender), marital_status: text(answers.marital_status),
      father_name: text(answers.father_name), spouse_name: text(answers.spouse_name), occupation_type: text(answers.occupation_type),
      income_slab: text(answers.income_slab), pep_details: text(answers.pep_details), country_of_birth: text(answers.country_of_birth),
      place_of_birth: text(answers.place_of_birth), nationality_country: text(answers.nationality_country),
      citizenship_countries: Array.isArray(answers.citizenship_countries) ? answers.citizenship_countries.join(', ') : text(answers.citizenship_countries),
      tax_residency_other_than_india: yesNo(answers.tax_residency_other_than_india), aadhaar_last4: text(answers.aadhaar_number),
      bank_account_verified: verifiedBank.has(id) ? 'yes' : hasBank.has(id) ? 'no' : null,
      user_created_at: iso(u.created_at), kyc_form_updated_at: iso(kf?.updated_at),
    }
    return [KYC_REPORT_COLUMNS.map((c) => row[c])]
  })

  const filter_by = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== '' && v !== false))
  return { data: { columns: [...KYC_REPORT_COLUMNS], rows }, filter_by, ...(refresh ? { refresh } : {}) }
}

