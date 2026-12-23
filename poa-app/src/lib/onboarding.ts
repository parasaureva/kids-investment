import type { Document, ObjectId, WithId } from 'mongodb'
import { userDataDb } from './db'
import { decrypt } from './crypto'
import { fp } from './finprim'
import { ApiError } from './http'
import { recordConsent } from './consents'
import { resourceByKey } from './fp/catalog'
import { objectsIn, saveObjects } from './fp/store'
import { proofTypes } from './fp/folio'
import { lookupPrefill, wipeLookupData } from './lookups'

// Phase 1: after KYC and the bank check, set the investor up on FinPrim, so orders can be placed. Every FinPrim
// object but the phone and email is saved by src/lib/fp/store.ts:
//   investor profile   POST /v2/investor_profiles      → poa_user_data.investor_profiles  { fp_id, user_id, data }
//   phone number       POST /v2/phone_numbers          → poa_user_data.users.finprim_contact.phone_id (only the id)
//   email address      POST /v2/email_addresses        → poa_user_data.users.finprim_contact.email_id, email
//   address            POST /v2/addresses              → poa_user_data.addresses
//   nominee            POST /v2/related_parties        → poa_user_data.related_parties
//     or no nominee                                    → poa_app.consents (type nominee_opt_out)
//   bank account       POST /v2/bank_accounts          → poa_user_data.bank_accounts (merged into the app's own row)
//   investment account POST /v2/mf_investment_accounts → poa_user_data.investment_accounts
// Every call is also written to poa_app.poa_api_logs (service "finprim").
// The user becomes READY (can invest) once the investment account exists.

export type Step = 'kyc' | 'bank' | 'details' | 'address' | 'nominee' | 'finish' | 'done'
type Row = WithId<Document>

const res = (key: string) => {
  const r = resourceByKey(key)
  if (!r) throw new Error(`No FinPrim resource ${key}`)
  return r
}

/** Saves FinPrim's answer (src/lib/fp/store.ts) and returns the saved FinPrim object. */
async function save(key: string, data: unknown, userId: ObjectId) {
  const objects = objectsIn(data)
  await saveObjects(res(key), objects, 'create', userId, 'app')
  return objects[0] as Record<string, unknown> & { id: string }
}

/** The user's phone and email on FinPrim: the ids the investment account's folio defaults need, and the email registered there. */
type FpContact = { phone_id?: string; email_id?: string; email?: string }

/** The user's records on FinPrim so far (each one the latest saved). */
export async function records(user: Row) {
  const ud = await userDataDb()
  // A profile already made for this user (e.g. by the old FinPrim console) is reused: by user_id, or by PAN if it was saved without one.
  let profile = await ud.collection('investor_profiles').findOne({ user_id: user._id }, { sort: { updated_at: -1 } })
  if (!profile && user.pan) {
    profile = await ud.collection('investor_profiles').findOne({ 'data.pan': user.pan, user_id: null }, { sort: { updated_at: -1 } })
    if (profile) await ud.collection('investor_profiles').updateOne({ _id: profile._id }, { $set: { user_id: user._id } })
  }
  const pid = profile?.fp_id as string | undefined
  const of = (col: string, field = 'data.profile') =>
    pid ? ud.collection(col).findOne({ [field]: pid }, { sort: { updated_at: -1 } }) : Promise.resolve(null)
  const [contact, address, nominee, fpBank, account, appBank, optOut] = await Promise.all([
    // Read again, not taken from `user`: createProfile may have just added the ids.
    ud.collection('users').findOne({ _id: user._id }, { projection: { finprim_contact: 1 } }).then((u) => (u?.finprim_contact ?? {}) as FpContact),
    of('addresses'), of('related_parties'),
    pid ? ud.collection('bank_accounts').findOne({ 'data.profile': pid, fp_id: { $exists: true } }, { sort: { updated_at: -1 } }) : null,
    of('investment_accounts', 'data.primary_investor'),
    user.default_bank_account_id ? ud.collection('bank_accounts').findOne({ _id: user.default_bank_account_id, user_id: user._id }) : null,
    (await userDataDb()).collection('consents').findOne({ user_id: user._id, type: 'nominee_opt_out' }),
  ])
  return { profile, contact, address, nominee, fpBank, account, appBank, optOut }
}

/** Which onboarding screen comes next. */
export function nextOf(user: Row, r: Awaited<ReturnType<typeof records>>): Step {
  if (r.account) return 'done'
  if (user.kyc_status !== 'VERIFIED') return 'kyc'
  if (r.appBank?.verification_status !== 'verified') return 'bank'
  if (!r.profile || !r.contact.phone_id || !r.contact.email_id) return 'details'
  if (!r.address) return 'address'
  if (!r.nominee && !r.optOut) return 'nominee'
  return 'finish'
}

// POA's KYC form spells a few values differently from FinPrim (master-db/data/ref_occupation.json, ref_pep_status.json).
const OCCUPATION: Record<string, string> = { housewife: 'house_wife' }
const PEP: Record<string, string> = { no_exposure: 'not_applicable', pep: 'pep_exposed', related_pep: 'pep_related' }

/**
 * What the details screen can fill in already, from KYC:
 *   users.name / pan / date_of_birth / email          (KYC check, POST /poa/pre_verifications)
 *   poa_app.kyc_details.form (or its poa_object)      (fresh KYC form answers: gender, occupation, income, PEP, birth, tax)
 * Users whose KYC was already done at a KRA have no KYC form, so only name, PAN, date of birth and email are known.
 * `from_kyc` lists the fields that came from the KYC form; the screen shows those as a summary instead of questions.
 */
export async function prefill(user: Row) {
  // The form the user actually finished: a submitted one first, else the latest with answers (skips empty / failed ones).
  const forms = await (await userDataDb()).collection('kyc_details').find({ user_id: user._id }).sort({ created_at: -1 }).toArray()
  const kyc = forms.find((f) => f.status === 'submitted') ?? forms.find((f) => f.form && Object.keys(f.form).length) ?? null
  const answers: Record<string, unknown> = { ...(kyc?.poa_object ?? {}), ...(kyc?.form ?? {}) }
  const text = (k: string) => (typeof answers[k] === 'string' && answers[k] ? answers[k] as string : null)
  const occupation = text('occupation_type') && (OCCUPATION[text('occupation_type')!] ?? text('occupation_type'))
  const pep = text('pep_details') && (PEP[text('pep_details')!] ?? text('pep_details'))
  const taxes = answers.tax_residency_other_than_india === true
    ? [1, 2].map((i) => answers[`non_indian_tax_residency_${i}`] as TaxResidency | null).filter((t): t is TaxResidency => Boolean(t?.country))
    : []
  const values = {
    gender: text('gender'), occupation, income_slab: text('income_slab'), pep_details: pep,
    country_of_birth: text('country_of_birth'), place_of_birth: text('place_of_birth'),
  }
  // "Fetch my details" (consent boxes on /login) fills what KYC didn't answer. Those stay questions on the screen (only KYC answers
  // become a summary), so the user checks and can change them; `from_lookup` lists them for the screen's note.
  const looked = await lookupPrefill(user)
  const fromLookup = {
    gender: values.gender ? null : looked.details?.gender ?? null,
    occupation: values.occupation ? null : looked.details?.occupation ?? null,
    income_slab: values.income_slab ? null : looked.details?.income_slab ?? null,
  }
  const email = user.email ?? text('email_address')
  return {
    name: user.name ?? null, pan: user.pan ? `${user.pan.slice(0, 3)}XX****${user.pan.slice(-1)}` : null, date_of_birth: user.date_of_birth ?? null,
    email: email ?? looked.details?.email ?? null, phone: user.phone as string,
    ...values,
    gender: values.gender ?? fromLookup.gender, occupation: values.occupation ?? fromLookup.occupation, income_slab: values.income_slab ?? fromLookup.income_slab,
    address: looked.address ?? null,
    from_lookup: [...Object.entries(fromLookup).filter(([, v]) => v).map(([k]) => k), ...(!email && looked.details?.email ? ['email'] : [])],
    other_tax_residencies: taxes,
    /** Whether the KYC form answered the tax question (false = India only). */
    tax_answered: typeof answers.tax_residency_other_than_india === 'boolean',
    from_kyc: Object.entries(values).filter(([, v]) => v).map(([k]) => k),
  }
}

/**
 * A tax residency outside India (FATCA & CRS): https://docs.fintechprimitives.com/identity/profiles/fatca-crs-individuals/
 * Only country, taxid_type and taxid_number: the cybrillapoa API's tax residency hash has no applicable_from / applicable_to
 * (sending them gets "JSON parse error" from the sandbox), though the general FATCA guide shows them.
 */
export type TaxResidency = { country: string; taxid_number: string }
export type BelongsTo = 'self' | 'spouse' | 'dependent_children' | 'dependent_parents' | 'dependent_siblings' | 'guardian'
export type Details = {
  gender: string; occupation: string; income_slab: string; pep_details: string; source_of_wealth: string
  country_of_birth: string; place_of_birth: string; email: string
  email_belongs_to: BelongsTo; phone_belongs_to: BelongsTo
  /** Countries other than India where the investor pays tax: up to 2 (the cybrillapoa gateway has no 4th residency for residents). */
  other_tax_residencies: TaxResidency[]
}

const ORDINAL = ['second', 'third'] as const

/** Tax residency fields: India + PAN only (the default), or India first and the other countries after it. */
function taxResidencies(pan: string, others: TaxResidency[]) {
  if (!others.length) return { use_default_tax_residences: true }
  return {
    use_default_tax_residences: false,
    first_tax_residency: { country: 'IN', taxid_type: 'pan', taxid_number: pan },
    ...Object.fromEntries(others.map((t, i) => [`${ORDINAL[i]}_tax_residency`, {
      country: t.country, taxid_type: 'tin', taxid_number: t.taxid_number,
    }])),
  }
}

/** Investor profile + phone + email on FinPrim. Name, PAN and date of birth come from KYC and can't be changed here. */
export async function createProfile(user: Row, d: Details, ip: string | null) {
  if (user.kyc_status !== 'VERIFIED') throw new ApiError(409, 'kyc_not_verified', 'Finish KYC first')
  if (!user.pan || !user.name || !user.date_of_birth) throw new ApiError(409, 'kyc_details_missing', 'PAN, name or date of birth is missing. Restart KYC.')
  let r = await records(user)
  const uid = user._id as ObjectId

  if (!r.profile) {
    const data = await fp('POST', '/v2/investor_profiles', {
      userId: uid,
      json: {
        type: 'individual', tax_status: 'resident_individual', name: user.name, date_of_birth: user.date_of_birth,
        gender: d.gender, occupation: d.occupation, pan: user.pan, country_of_birth: d.country_of_birth, place_of_birth: d.place_of_birth,
        ...taxResidencies(user.pan, d.other_tax_residencies), source_of_wealth: d.source_of_wealth, income_slab: d.income_slab,
        pep_details: d.pep_details, ip_address: ip ?? '127.0.0.1',
      },
    })
    await save('investor-profiles', data, uid)
    r = await records(user)
  }
  const profile = r.profile!.fp_id as string
  const users = (await userDataDb()).collection('users')
  if (!r.contact.phone_id) {
    const p = await fp<{ id: string }>('POST', '/v2/phone_numbers', { userId: uid, json: { profile, isd: '91', number: user.phone, belongs_to: d.phone_belongs_to } })
    await users.updateOne({ _id: uid }, { $set: { 'finprim_contact.phone_id': p.id, updated_at: new Date() } })
  }
  if (!r.contact.email_id) {
    const e = await fp<{ id: string }>('POST', '/v2/email_addresses', { userId: uid, json: { profile, email: d.email, belongs_to: d.email_belongs_to } })
    await users.updateOne({ _id: uid }, { $set: {
      'finprim_contact.email_id': e.id, 'finprim_contact.email': d.email, ...(user.email ? {} : { email: d.email }), updated_at: new Date(),
    } })
  }
}

export type Address = { line1: string; line2?: string; line3?: string; postal_code: string }

async function needProfile(user: Row) {
  const r = await records(user)
  if (!r.profile) throw new ApiError(409, 'no_profile', 'Add your details first')
  return { r, profile: r.profile.fp_id as string, uid: user._id as ObjectId }
}

/** Communication address on FinPrim (city and state are filled in by FinPrim from the pincode). */
export async function createAddress(user: Row, a: Address) {
  const { r, profile, uid } = await needProfile(user)
  if (r.address) return
  await save('addresses', await fp('POST', '/v2/addresses', {
    userId: uid, json: { profile, ...a, country: 'IN', nature: 'residential' },
  }), uid)
}

type Contact = { email?: string; phone?: string; address?: Address; same_as_mine?: boolean }
type IdProof = { type: 'pan' | 'aadhaar' | 'passport' | 'driving_licence'; number: string }
export type Nominee = {
  name: string; relationship: string; date_of_birth: string
  id_proof?: IdProof; contact?: Contact
  guardian?: { name?: string; id_proof?: IdProof; contact?: Contact }
}

const PROOF_KEY: Record<IdProof['type'], string> = { pan: 'pan', aadhaar: 'aadhaar_number', passport: 'passport_number', driving_licence: 'driving_licence_number' }
const age = (dob: string) => {
  const b = new Date(`${dob}T00:00:00Z`), n = new Date()
  return n.getUTCFullYear() - b.getUTCFullYear() - (n.getUTCMonth() < b.getUTCMonth() || (n.getUTCMonth() === b.getUTCMonth() && n.getUTCDate() < b.getUTCDate()) ? 1 : 0)
}

/**
 * One nominee (100%) on FinPrim. 18 or older: their own contact and ID; under 18: a guardian's.
 * The guardian can't be the investor: FinPrim rejects a guardian PAN equal to the investor's PAN.
 */
export async function createNominee(user: Row, n: Nominee) {
  const { r, profile, uid } = await needProfile(user)
  if (r.nominee) return
  const mine = {
    email: r.contact.email as string, phone: { isd: '91', number: user.phone as string },
    address: r.address ? (({ line1, line2, line3, city, state, postal_code, country }) => ({ line1, line2, line3, city, state, postal_code, country }))(r.address.data) : undefined,
  }
  const contact = (c: Contact | undefined, who: string) => {
    if (c?.same_as_mine) {
      if (!mine.address) throw new ApiError(409, 'no_address', 'Add your address first')
      return mine
    }
    if (!c?.email || !c.phone || !c.address) throw new ApiError(400, 'validation_failed', `Add the ${who}'s email, phone and address, or use yours`)
    return { email: c.email, phone: { isd: '91', number: c.phone }, address: { ...c.address, country: 'IN' } }
  }
  const body: Record<string, unknown> = { profile, name: n.name, relationship: n.relationship, date_of_birth: n.date_of_birth }
  if (age(n.date_of_birth) >= 18) {
    if (!n.id_proof) throw new ApiError(400, 'validation_failed', "Add one of the nominee's ID numbers")
    const c = contact(n.contact, 'nominee')
    Object.assign(body, { email_address: c.email, phone_number: c.phone, address: c.address, [PROOF_KEY[n.id_proof.type]]: n.id_proof.number })
  } else {
    const g = n.guardian ?? {}
    if (!g.name || !g.id_proof) throw new ApiError(400, 'validation_failed', "Add the guardian's name and one of their ID numbers")
    if (g.id_proof.type === 'pan' && g.id_proof.number === user.pan) {
      throw new ApiError(400, 'validation_failed', "The guardian can't be you. Add the nominee's other parent or legal guardian.")
    }
    const c = contact(g.contact, 'guardian')
    Object.assign(body, {
      guardian_name: g.name, guardian_email_address: c.email, guardian_phone_number: c.phone,
      guardian_address: c.address, [`guardian_${PROOF_KEY[g.id_proof.type]}`]: g.id_proof.number,
    })
  }
  await save('related-parties', await fp('POST', '/v2/related_parties', { userId: uid, json: body }), uid)
}

/** "I don't want to add a nominee": recorded in poa_app.consents (type nominee_opt_out). */
export async function optOutOfNominee(user: Row, ip: string | null) {
  await needProfile(user)
  await recordConsent(user._id as ObjectId, 'nominee_opt_out', ip)
}

// The app stores NRE / NRO as nre_savings / nro_savings; FinPrim calls them nre / nro.
const BANK_TYPE: Record<string, string> = { savings: 'savings', current: 'current', nre_savings: 'nre', nro_savings: 'nro' }

/**
 * The verified bank account on FinPrim, then the MF investment account with its folio defaults. User → READY.
 * `visibility`: what statements show about the nominee (all names, or only that there is one).
 */
export type Visibility = 'show_all_nominee_names' | 'show_nomination_status'
export async function finish(user: Row, visibility: Visibility = 'show_all_nominee_names') {
  let r = await records(user)
  if (r.account) return
  const step = nextOf(user, r)
  if (step !== 'finish') throw new ApiError(409, 'not_ready_to_finish', `Complete the ${step} step first`)
  const uid = user._id as ObjectId
  const profile = r.profile!.fp_id as string

  if (!r.fpBank) {
    const b = r.appBank!
    await save('bank-accounts', await fp('POST', '/v2/bank_accounts', {
      userId: uid,
      json: {
        profile, primary_account_holder_name: user.name, account_number: decrypt(b.account_number_encrypted),
        type: BANK_TYPE[b.account_type] ?? 'savings', ifsc_code: b.ifsc_code,
      },
    }), uid)
    r = await records(user)
    if (!r.fpBank) throw new ApiError(500, 'bank_not_saved', 'FinPrim created the bank account but it was not saved')
  }

  const folio: Record<string, unknown> = {
    communication_email_address: r.contact.email_id, communication_mobile_number: r.contact.phone_id,
    communication_address: r.address!.fp_id, payout_bank_account: r.fpBank.fp_id,
  }
  if (r.nominee) {
    const party = r.nominee.data as Record<string, unknown>
    const minor = age(String(party.date_of_birth)) < 18
    Object.assign(folio, {
      nominee1: r.nominee.fp_id, nominee1_allocation_percentage: 100,
      [minor ? 'nominee1_guardian_identity_proof_type' : 'nominee1_identity_proof_type']: proofTypes(party)[0],
      nominations_info_visibility: visibility,
    })
  }
  await save('investment-accounts', await fp('POST', '/v2/mf_investment_accounts', {
    userId: uid, json: { primary_investor: profile, holding_pattern: 'single', folio_defaults: folio },
  }), uid)
  await (await userDataDb()).collection('users').updateOne({ _id: uid }, { $set: { onboarding_stage: 'READY', updated_at: new Date() } })
  // Sign-up is done: the details fetched by "Fetch my details" have been used, so they are deleted (lookups.data_enc).
  await wipeLookupData(uid)
}

/** Everything the onboarding screen shows: the next step, what's done, and values to pre-fill. */
export async function onboardingView(user: Row) {
  const r = await records(user)
  const d = (x: Row | null) => (x ? x.data as Record<string, unknown> : null)
  return {
    next: nextOf(user, r),
    /** "About you" (/about) answered: the details and address steps are made from it (POST /api/onboarding/prepare). */
    has_about: Boolean(user.about),
    done: {
      profile: d(r.profile) && {
        id: r.profile!.fp_id, name: d(r.profile)!.name, occupation: d(r.profile)!.occupation, country_of_birth: d(r.profile)!.country_of_birth,
        // Countries of tax residency, India first.
        tax_countries: (['first', 'second', 'third', 'fourth'] as const)
          .map((o) => (d(r.profile)![`${o}_tax_residency`] as { country?: string } | null)?.country).filter(Boolean),
      },
      phone: r.contact.phone_id ? { id: r.contact.phone_id, number: user.phone as string } : null,
      email: r.contact.email_id ? { id: r.contact.email_id, email: r.contact.email ?? null } : null,
      address: d(r.address) && { id: r.address!.fp_id, line1: d(r.address)!.line1, city: d(r.address)!.city, state: d(r.address)!.state, postal_code: d(r.address)!.postal_code },
      nominee: d(r.nominee) && { id: r.nominee!.fp_id, name: d(r.nominee)!.name, relationship: d(r.nominee)!.relationship },
      nominee_opt_out: Boolean(r.optOut),
      bank: d(r.fpBank) && { id: r.fpBank!.fp_id, bank_name: r.fpBank!.bank_name ?? d(r.fpBank)!.bank_name, last4: r.fpBank!.account_number_last4 },
      // The POA-verified account that "finish" adds to FinPrim.
      app_bank: r.appBank && { bank_name: r.appBank.bank_name ?? null, last4: r.appBank.account_number_last4, verified: r.appBank.verification_status === 'verified' },
      account: d(r.account) && { id: r.account!.fp_id, holding_pattern: d(r.account)!.holding_pattern },
    },
    prefill: await prefill(user),
  }
}

/**
 * READY means the FinPrim investment account exists. Users marked READY by the old rule (bank verified) without one go
 * back to KYC_VERIFIED so they finish these steps; a READY user is never changed otherwise. Returns the user as stored.
 */
export async function syncReady(user: Row): Promise<Row> {
  if (user.onboarding_stage !== 'READY') return user
  if ((await records(user)).account) return user
  const users = (await userDataDb()).collection('users')
  return (await users.findOneAndUpdate({ _id: user._id }, { $set: { onboarding_stage: 'KYC_VERIFIED', updated_at: new Date() } }, { returnDocument: 'after' }))!
}
