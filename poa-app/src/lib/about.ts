import type { Document, WithId } from 'mongodb'
import { z } from 'zod'
import { userDataDb } from './db'
import { recordConsent } from './consents'
import { ApiError } from './http'
import { lookupPrefill } from './lookups'

// "About you" (/about): the one page of questions after the KYC check. The answers are kept on users.about and then
// sent wherever they're needed, so the user answers each question once:
//   POA KYC form (users not yet KYC-registered)  marital status, father's / spouse's name, gender, occupation, income,
//                                                PEP, place / country of birth, location  (src/app/kyc/form/page.tsx)
//   FinPrim investor profile + address           gender, occupation, income, PEP, source of wealth, birth, email, address
//                                                (POST /api/onboarding/prepare → src/lib/onboarding.ts)
//   Bank account                                 preferred payment mode (set here; the account is added before this page)
// Values use FinPrim's spellings; the KYC form page maps the few that POA spells differently.

type Row = WithId<Document>

const name = (label: string) => z.string().trim().min(2, `${label} is required`).max(70).regex(/^[A-Za-z .]+$/, 'Letters, spaces and dots only')
export const About = z.object({
  // Optional, except for users who need the KYC form (POA's KYC form requires them; FinPrim doesn't take them).
  marital_status: z.enum(['married', 'unmarried', 'others'], 'Choose your marital status').optional(),
  father_name: name("Father's name").optional(),
  spouse_name: name("Spouse's name").optional(),
  pep_details: z.enum(['not_applicable', 'pep_exposed', 'pep_related'], 'Choose one'),
  place_of_birth: z.string().trim().min(2, 'Place of birth is required').max(60),
  // India only (the app is for Indian residents); not asked.
  country_of_birth: z.literal('IN').default('IN'),
  source_of_wealth: z.enum(['salary', 'business', 'gift', 'ancestral_property', 'rental_income', 'prize_money', 'royalty', 'others'], 'Choose one'),
  preferred_payment_mode: z.enum(['UPI', 'NETBANKING']),
  // Usually fetched ("Fetch my details") or known from KYC; asked on the page only when missing.
  gender: z.enum(['male', 'female', 'transgender'], 'Choose your gender'),
  occupation: z.enum(['business', 'professional', 'retired', 'house_wife', 'student', 'public_sector_service', 'private_sector_service',
    'government_service', 'others', 'agriculture', 'doctor', 'forex_dealer', 'service'], 'Choose your occupation'),
  income_slab: z.enum(['upto_1lakh', 'above_1lakh_upto_5lakh', 'above_5lakh_upto_10lakh', 'above_10lakh_upto_25lakh', 'above_25lakh_upto_1cr', 'above_1cr'], 'Choose your income'),
  email: z.string().trim().toLowerCase().email('Enter a valid email'),
  address: z.object({
    line1: z.string().trim().min(1, 'Line 1 is required').max(100),
    line2: z.string().trim().max(100).optional(),
    line3: z.string().trim().max(100).optional(),
    postal_code: z.string().trim().regex(/^[1-9]\d{5}$/, 'Pincode is 6 digits'),
  }),
  // Only for users who need the KYC form: its declaration, and the location KYC rules require.
  kyc_declarations: z.boolean().optional(),
  geo_location: z.object({ latitude: z.number(), longitude: z.number() }).optional(),
})
export type AboutAnswers = z.infer<typeof About>

/** Users whose KYC check asked for POA's KYC form. */
export const needsKycForm = (user: Row) => user.kyc_status === 'NOT_COMPLIANT' || user.kyc_status === 'FORM_IN_PROGRESS'

/**
 * "About you" is answered. If the KYC form turned out to be needed only after the answers were saved, they don't have its
 * declaration (or location), so the page is shown again, filled in.
 */
export const hasAbout = (user: Row) => Boolean(user.about) && (!needsKycForm(user) || Boolean(user.about.kyc_declarations))

/** Saves the answers on the user (and the KYC declaration as a consent, when given). */
export async function saveAbout(user: Row, a: AboutAnswers, ip: string | null) {
  if (needsKycForm(user) && !a.kyc_declarations) {
    throw new ApiError(400, 'validation_failed', 'Accept the KYC declaration to continue', { kyc_declarations: ['Tick the declaration to continue'] })
  }
  if (needsKycForm(user)) {
    // POA's KYC form: marital status, then the spouse's name when married, the father's name otherwise.
    const fields: Record<string, string[]> = {}
    if (!a.marital_status) fields.marital_status = ['Choose your marital status']
    else if (a.marital_status === 'married' && !a.spouse_name) fields.spouse_name = ["Spouse's name is required"]
    else if (a.marital_status !== 'married' && !a.father_name) fields.father_name = ["Father's name is required"]
    if (Object.keys(fields).length) throw new ApiError(400, 'validation_failed', 'Some fields are missing or invalid', fields)
  }
  if (a.kyc_declarations) await recordConsent(user._id, 'kyc_declarations', ip)
  const about = {
    ...a, marital_status: a.marital_status ?? null, father_name: a.father_name ?? null,
    spouse_name: a.marital_status === 'married' ? a.spouse_name ?? null : null, saved_at: new Date(),
  }
  const db = await userDataDb()
  await db.collection('users').updateOne({ _id: user._id }, { $set: { about, updated_at: new Date() } })
  // The bank account is added before this page now: give it the payment mode chosen here, unless it has one.
  await db.collection('bank_accounts').updateMany(
    { user_id: user._id, verification_status: { $exists: true }, preferred_payment_mode: null },
    { $set: { preferred_payment_mode: a.preferred_payment_mode, updated_at: new Date() } },
  )
}

/** What the page starts with: earlier answers, else what was fetched or is known from KYC. */
export async function aboutView(user: Row) {
  const looked = await lookupPrefill(user)
  const saved = (user.about ?? null) as (AboutAnswers & { saved_at: Date }) | null
  return {
    saved: Boolean(saved),
    needs_kyc_form: needsKycForm(user),
    known: { name: user.name ?? null, date_of_birth: user.date_of_birth ?? null, phone: user.phone as string },
    values: {
      marital_status: saved?.marital_status ?? null, father_name: saved?.father_name ?? null, spouse_name: saved?.spouse_name ?? null,
      pep_details: saved?.pep_details ?? null, place_of_birth: saved?.place_of_birth ?? null, country_of_birth: saved?.country_of_birth ?? 'IN',
      source_of_wealth: saved?.source_of_wealth ?? null, preferred_payment_mode: saved?.preferred_payment_mode ?? 'UPI',
      gender: saved?.gender ?? looked.details?.gender ?? null,
      occupation: saved?.occupation ?? looked.details?.occupation ?? null,
      income_slab: saved?.income_slab ?? looked.details?.income_slab ?? null,
      email: saved?.email ?? user.email ?? looked.kyc?.email ?? null,
      address: saved?.address ?? (looked.address ? { ...looked.address, postal_code: looked.address.postal_code ?? '' } : null),
      /** For the KYC form (asked on /about when the form is needed). */
      geo_location: saved?.geo_location ?? null,
    },
  }
}
