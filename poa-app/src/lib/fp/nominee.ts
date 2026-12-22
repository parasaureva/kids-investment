// A nominee (Related Party): its age, and which field holds the number for each ID proof type.
// https://fintechprimitives.com/docs/api/cybrillapoa/#create-a-related-party
//   18 or older → the nominee's own email, phone number, address and ID proof ("Can be given only if related party age > 18")
//   under 18    → the guardian's name, email, phone, address and ID proof ("Can be given only if related party age < 18")
// The docs' note: "Any one among the supported identity proofs should be collected for a related party (or guardian in case
// of minor related party) before attempting a new folio creation request." So one ID proof is asked for either way.
// The docs don't say which side exactly 18 falls on; it is treated as an adult here.

/** The ID proof types FinPrim names (folio_defaults nomineeN_identity_proof_type) → the related party field for its number. */
export const PROOF_FIELD: Record<string, string> = {
  pan: 'pan', aadhaar: 'aadhaar_number', passport: 'passport_number', driving_licence: 'driving_licence_number',
}

/** Whole years from a yyyy-mm-dd date of birth to today; null if the date isn't complete or is in the future. */
export function ageFrom(dob: unknown): number | null {
  if (typeof dob !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null
  const [y, m, d] = dob.split('-').map(Number)
  const now = new Date()
  const month = now.getMonth() + 1
  const age = now.getFullYear() - y - (month < m || (month === m && now.getDate() < d) ? 1 : 0)
  return age >= 0 ? age : null
}
