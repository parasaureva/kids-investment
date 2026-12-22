import { z } from 'zod'
import { userDataDb } from '@/lib/db'
import { ApiError, body, clientIp, handle, ok } from '@/lib/http'
import { recordConsent } from '@/lib/consents'
import { decide, kycCallbackUrls, kycFormView, saveKycForm, type PoaKycForm, type PoaPreVerification } from '@/lib/kyc'
import { poa } from '@/lib/poa'
import { assertAllowed } from '@/lib/references'
import { requireUser } from '@/lib/session'

// The POA KYC form (only for users whose KYC check said they are not KYC-compliant).
// https://poa.cybrilla.com/docs/additional-apis/kyc-forms

/** POST — create the form. Type (fresh / modify) comes from the KYC check result. POST /poa/kyc_forms */
export const POST = handle(async () => {
  const user = await requireUser()
  if (!user.latest_pre_verification_id) throw new ApiError(409, 'kyc_not_started', 'Start KYC first: POST /api/kyc/start')
  const check = await (await userDataDb()).collection('pre_verifications').findOne({ pre_verification_id: user.latest_pre_verification_id })
  const result = check ? decide(check.poa_object as PoaPreVerification) : null
  if (result?.next !== 'kyc_form') {
    throw new ApiError(409, 'kyc_form_not_needed', `KYC form is not needed right now (next: ${result?.next ?? 'check KYC status'})`)
  }
  const existing = user.latest_kyc_form_id
    ? await (await userDataDb()).collection('kyc_details').findOne({ kyc_form_id: user.latest_kyc_form_id, status: { $nin: ['failed', 'expired'] } })
    : null
  if (existing) throw new ApiError(409, 'kyc_form_exists', 'A KYC form is already in progress: GET /api/kyc/form')

  const form = await poa<PoaKycForm>('POST', '/poa/kyc_forms', {
    userId: user._id,
    json: {
      type: result.kyc_form_type,
      pan: user.pan, name: user.name, date_of_birth: user.date_of_birth,
      ...(user.email ? { email_address: user.email } : {}),
      phone_number: { isd: '+91', number: user.phone }, // POA sandbox only accepts '+91' (tested 9 Dec 2026)
      ...kycCallbackUrls(),
    },
  })
  await saveKycForm(user, form)
  return ok(kycFormView(form), 201)
})

/** GET — refresh status, `fields_needed`, DigiLocker link, e-sign link. GET /poa/kyc_forms/:id */
export const GET = handle(async () => {
  const user = await requireUser()
  if (!user.latest_kyc_form_id) throw new ApiError(404, 'no_kyc_form', 'No KYC form yet: POST /api/kyc/form')
  const form = await poa<PoaKycForm>('GET', `/poa/kyc_forms/${user.latest_kyc_form_id}`, { userId: user._id })
  await saveKycForm(user, form)
  return ok(kycFormView(form))
})

// Field names and allowed values exactly as in the POA KYC form (checked against poa_references).
const TaxResidency = z.object({ country: z.string().length(2).toUpperCase(), taxid_number: z.string().min(1) })
const Fields = z.object({
  email_address: z.email().optional(),
  residential_status: z.string().optional(),
  gender: z.string().optional(),
  marital_status: z.string().optional(),
  father_name: z.string().trim().max(70).optional(),
  spouse_name: z.string().trim().max(70).optional(),
  occupation_type: z.string().optional(),
  income_slab: z.string().optional(),
  pep_details: z.string().optional(),
  country_of_birth: z.string().length(2).toUpperCase().optional(),
  place_of_birth: z.string().trim().max(60).optional(),
  citizenship_countries: z.array(z.string().length(2).toUpperCase()).max(1).optional(),
  nationality_country: z.string().length(2).toUpperCase().optional(),
  tax_residency_other_than_india: z.boolean().optional(),
  non_indian_tax_residency_1: TaxResidency.optional(),
  non_indian_tax_residency_2: TaxResidency.optional(),
  non_indian_tax_residency_3: TaxResidency.optional(),
  aadhaar_number: z.string().regex(/^\d{4}$/, 'Last 4 digits only').optional(),
  geo_location: z.object({ latitude: z.number(), longitude: z.number() }).optional(),
  declarations_accepted: z.literal(true, 'Accept the declarations to continue'),
})

/** PATCH — send the form fields (marital status, occupation, income, PEP, father's name…). PATCH /poa/kyc_forms */
export const PATCH = handle(async (req: Request) => {
  const user = await requireUser()
  if (!user.latest_kyc_form_id) throw new ApiError(404, 'no_kyc_form', 'No KYC form yet: POST /api/kyc/form')
  const { declarations_accepted, ...fields } = await body(req, Fields)
  void declarations_accepted

  await Promise.all([
    assertAllowed('ref_residential_status', 'residential_status', fields.residential_status),
    assertAllowed('ref_gender', 'gender', fields.gender),
    assertAllowed('ref_marital_status', 'marital_status', fields.marital_status),
    assertAllowed('ref_occupation', 'occupation_type', fields.occupation_type),
    assertAllowed('ref_income_slab', 'income_slab', fields.income_slab),
    assertAllowed('ref_pep_status', 'pep_details', fields.pep_details),
  ])
  // POA: spouse_name is needed when married; father_name when unmarried / others.
  if (fields.marital_status === 'married' && !fields.spouse_name) {
    throw new ApiError(400, 'spouse_name_required', 'Spouse name is needed when married')
  }
  if (fields.marital_status && fields.marital_status !== 'married' && !fields.father_name) {
    throw new ApiError(400, 'father_name_required', "Father's name is needed when unmarried or others")
  }

  await recordConsent(user._id, 'kyc_declarations', clientIp(req))
  const { geo_location, ...rest } = fields
  const payload = { id: user.latest_kyc_form_id, ...rest, ...(geo_location ? { geolocation: geo_location } : {}) }
  const form = await poa<PoaKycForm>('PATCH', '/poa/kyc_forms', { userId: user._id, json: payload })
  await saveKycForm(user, form, fields)
  if (fields.email_address) {
    await (await userDataDb()).collection('users').updateOne({ _id: user._id }, { $set: { email: fields.email_address, updated_at: new Date() } })
  }
  return ok(kycFormView(form))
})
