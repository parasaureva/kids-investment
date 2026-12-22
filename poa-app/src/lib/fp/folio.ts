import { ageFrom, PROOF_FIELD } from './nominee'

// A nominee's identity proof types, for folio_defaults on an MF investment account (nomineeN_identity_proof_type /
// nomineeN_guardian_identity_proof_type: "The respective proof number should be specified in the mentioned related_party").
// https://fintechprimitives.com/docs/api/cybrillapoa/#create-an-mf-investment-account

type Row = Record<string, unknown>

export const isMinor = (party?: Row | null) => { const a = ageFrom(party?.date_of_birth); return a !== null && a < 18 }
/** The proof types this nominee has a number for: its own (pan, aadhaar_number…) or, for a minor, its guardian's. */
export function proofTypes(party?: Row | null): string[] {
  if (!party) return []
  const p = isMinor(party) ? 'guardian_' : ''
  return Object.entries(PROOF_FIELD).filter(([, field]) => party[`${p}${field}`]).map(([type]) => type)
}
