import { z } from 'zod'
import { ApiError, clientIp, handle, ok } from '@/lib/http'
import { referenceRows } from '@/lib/references'
import { createAddress, createNominee, createProfile, finish, onboardingView, optOutOfNominee } from '@/lib/onboarding'
import { requireUser } from '@/lib/session'

// The steps after KYC and the bank check. Each one calls FinPrim (sandbox) and saves the result; see src/lib/onboarding.ts.
//   POST /api/onboarding/details  → /v2/investor_profiles, /v2/phone_numbers, /v2/email_addresses
//   POST /api/onboarding/address  → /v2/addresses
//   POST /api/onboarding/nominee  → /v2/related_parties, or { opt_out: true } → consents (nominee_opt_out)
//   POST /api/onboarding/finish   → /v2/bank_accounts, /v2/mf_investment_accounts; user → READY. Body: { nominations_info_visibility? }
// Each returns the updated GET /api/onboarding view.

const pincode = z.string().trim().regex(/^[1-9]\d{5}$/, 'Pincode is 6 digits')
const line = (label: string) => z.string().trim().min(1, `${label} is required`).max(100, `${label} is at most 100 characters`)
const Addr = z.object({ line1: line('Line 1'), line2: z.string().trim().max(100).optional(), line3: z.string().trim().max(100).optional(), postal_code: pincode })
const phone = z.string().trim().regex(/^[6-9]\d{9}$/, 'Mobile number is 10 digits')
const email = z.string().trim().toLowerCase().email('Enter a valid email')
const Contact = z.object({ same_as_mine: z.boolean().optional(), email: email.optional(), phone: phone.optional(), address: Addr.optional() })
const Proof = z.object({ type: z.enum(['pan', 'aadhaar', 'passport', 'driving_licence']), number: z.string().trim().toUpperCase().min(4, 'Enter the ID number') })
  .superRefine((p, ctx) => {
    if (p.type === 'pan' && !/^[A-Z]{5}\d{4}[A-Z]$/.test(p.number)) ctx.addIssue({ code: 'custom', path: ['number'], message: 'PAN looks like ABCDE1234F' })
    if (p.type === 'aadhaar' && !/^\d{4}$/.test(p.number)) ctx.addIssue({ code: 'custom', path: ['number'], message: 'Enter the last 4 digits of the Aadhaar' })
  })

// Who an email / mobile number belongs to (FinPrim belongs_to; pms, custodian and poa left out).
const BelongsTo = z.enum(['self', 'spouse', 'dependent_children', 'dependent_parents', 'dependent_siblings', 'guardian']).default('self')
// A tax residency outside India: country and TIN (the cybrillapoa API takes no from / to dates).
const TaxResidency = z.object({
  country: z.string().trim().toUpperCase().length(2, 'Choose a country').refine((c) => c !== 'IN', 'India is already included'),
  taxid_number: z.string().trim().min(3, 'Enter the tax ID (TIN)').max(30),
})

// FinPrim's values (Create an Investor Profile / Create a Related Party).
const Details = z.object({
  gender: z.enum(['male', 'female', 'transgender']),
  occupation: z.enum(['business', 'professional', 'retired', 'house_wife', 'student', 'public_sector_service', 'private_sector_service',
    'government_service', 'others', 'agriculture', 'doctor', 'forex_dealer', 'service']),
  income_slab: z.enum(['upto_1lakh', 'above_1lakh_upto_5lakh', 'above_5lakh_upto_10lakh', 'above_10lakh_upto_25lakh', 'above_25lakh_upto_1cr', 'above_1cr']),
  pep_details: z.enum(['not_applicable', 'pep_exposed', 'pep_related']),
  source_of_wealth: z.enum(['salary', 'business', 'gift', 'ancestral_property', 'rental_income', 'prize_money', 'royalty', 'others']),
  country_of_birth: z.string().trim().toUpperCase().length(2, 'Choose a country'),
  place_of_birth: z.string().trim().min(2, 'Place of birth is required').max(60),
  email,
  email_belongs_to: BelongsTo,
  phone_belongs_to: BelongsTo,
  other_tax_residencies: z.array(TaxResidency).max(2, 'Add at most 2 other countries').default([])
    .refine((l) => new Set(l.map((t) => t.country)).size === l.length, 'Each country only once'),
})
const RELATIONSHIPS = ['father', 'mother', 'court_appointed_legal_guardian', 'aunt', 'brother_in_law', 'brother', 'daughter', 'daughter_in_law',
  'father_in_law', 'grand_daughter', 'grand_father', 'grand_mother', 'grand_son', 'mother_in_law', 'nephew', 'niece', 'sister', 'sister_in_law',
  'son', 'son_in_law', 'spouse', 'uncle', 'others'] as const
const OptOut = z.object({ opt_out: z.literal(true), consent: z.literal(true, 'Tick the declaration to continue without a nominee') })
const Nominee = z.object({
  name: z.string().trim().min(2, 'Name is required').max(40, 'At most 40 characters').regex(/^[A-Za-z .]+$/, 'Letters, spaces and dots only'),
  relationship: z.enum(RELATIONSHIPS, 'Choose a relationship'),
  date_of_birth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth is yyyy-mm-dd')
    .refine((d) => !Number.isNaN(Date.parse(d)) && Date.parse(d) < Date.now(), 'Enter a past date'),
  id_proof: Proof.optional(),
  contact: Contact.optional(),
  guardian: z.object({ name: z.string().trim().max(35, 'At most 35 characters').regex(/^[A-Za-z .]*$/, 'Letters, spaces and dots only').optional(), id_proof: Proof.optional(), contact: Contact.optional() }).optional(),
})

// What statements show about the nominee: all names, or only that there is a nomination.
const Finish = z.object({ nominations_info_visibility: z.enum(['show_all_nominee_names', 'show_nomination_status']).default('show_all_nominee_names') })

/** Countries must be in poa_references.ref_country (ISO codes); errors are keyed like the fields. */
async function checkCountries(birth: string, taxes: { country: string }[]) {
  const codes = new Set((await referenceRows('ref_country')).map((r) => r.api_value))
  const fields: Record<string, string[]> = {}
  if (!codes.has(birth)) fields.country_of_birth = ['Choose a country from the list']
  taxes.forEach((t, i) => { if (!codes.has(t.country)) fields[`other_tax_residencies.${i}.country`] = ['Choose a country from the list'] })
  if (Object.keys(fields).length) throw new ApiError(400, 'validation_failed', 'Some fields are missing or invalid', fields)
}

/** Parses the body; errors are keyed by dotted path (e.g. "guardian.contact.address.postal_code") so nested fields can show them. */
async function parse<T extends z.ZodType>(raw: unknown, schema: T): Promise<z.infer<T>> {
  const r = schema.safeParse(raw)
  if (r.success) return r.data
  const fields: Record<string, string[]> = {}
  for (const i of r.error.issues) (fields[i.path.join('.') || '_'] ??= []).push(i.message)
  throw new ApiError(400, 'validation_failed', 'Some fields are missing or invalid', fields)
}

export const POST = handle(async (req: Request, ctx: { params: Promise<{ step: string }> }) => {
  const { step } = await ctx.params
  const user = await requireUser()
  const raw = await req.json().catch(() => { throw new ApiError(400, 'invalid_json', 'Request body must be JSON') })
  switch (step) {
    case 'details': {
      const d = await parse(raw, Details)
      await checkCountries(d.country_of_birth, d.other_tax_residencies)
      await createProfile(user, d, clientIp(req))
      break
    }
    case 'address': await createAddress(user, await parse(raw, Addr)); break
    // "About you" (/about) already has the answers: make the investor profile and address from them, no screen needed.
    case 'prepare': {
      const a = user.about as Record<string, unknown> | undefined
      if (!a) throw new ApiError(409, 'about_missing', 'Answer the About you page first')
      const d = await parse({
        gender: a.gender, occupation: a.occupation, income_slab: a.income_slab, pep_details: a.pep_details,
        source_of_wealth: a.source_of_wealth, country_of_birth: a.country_of_birth, place_of_birth: a.place_of_birth,
        email: user.email ?? a.email, other_tax_residencies: [],
      }, Details)
      await checkCountries(d.country_of_birth, d.other_tax_residencies)
      await createProfile(user, d, clientIp(req))
      await createAddress(await requireUser(), await parse(a.address, Addr))
      break
    }
    case 'nominee':
      if ((raw as { opt_out?: unknown })?.opt_out === true) { await parse(raw, OptOut); await optOutOfNominee(user, clientIp(req)) }
      else await createNominee(user, await parse(raw, Nominee))
      break
    case 'finish': await finish(user, (await parse(raw, Finish)).nominations_info_visibility); break
    default: throw new ApiError(404, 'not_found', `No onboarding step ${step}`)
  }
  return ok(await onboardingView(await requireUser()))
})
