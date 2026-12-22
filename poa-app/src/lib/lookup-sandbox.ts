import crypto from 'node:crypto'
import { isFpSandbox } from './finprim'

// Sandbox stand-in for Cybrilla's Lookup APIs, so the "Fetch my details" flow can be tried before Cybrilla turns them on
// for our account (until then every real call answers "Partner is not whitelisted for ZTO usage").
// Only in the sandbox (FP_SANDBOX=true / s.finprim.com), and only for mobile numbers ending in:
//   3751 → details of a KYC-registered person: PAN ????P3751? (the sandbox KYC check passes)
//   3753 → same, PAN ????P3753? (the sandbox KYC check asks for the KYC form)
//   0000 → nothing found (both lookups fail)
// Every other number calls Cybrilla. The details are made up and shaped like Cybrilla's answer
// (https://poa.cybrilla.com/docs/additional-apis/lookups); like Cybrilla, a lookup is "pending" when created and answered
// on the next check. The PAN letters and the account number come from the mobile number, so each test number is unique
// (users.pan is unique) and the same number always gives the same details.

const ENDINGS = ['3751', '3753', '0000']
const LETTERS = 'ABCDEFGHJKLMNPQSTUVWXYZ' // no I, O or R (a PAN ending in R is rejected by the sandbox KRA)
// The sandbox's PAN check reads the 5th letter: A = "Aadhaar not linked", I = invalid
// (https://poa.cybrilla.com/docs/additional-apis/pre-verifications#testing), so it never gets those.
const FIFTH = 'BCDEFGHJKLMNPQSTUVWXYZ'

export const isSimulated = (phone: string) => isFpSandbox() && ENDINGS.includes(phone.slice(-4))

function pan(phone: string) {
  const h = crypto.createHash('sha256').update(phone).digest()
  const l = (i: number, set = LETTERS) => set[h[i] % set.length]
  return `${l(0)}${l(1)}${l(2)}P${l(3, FIFTH)}${phone.slice(-4)}${l(4)}`
}

const NAME = 'Sandbox Lookup Investor'

export function simulatedAnswer(type: 'customer_data' | 'bank_account', phone: string, nameSent: string | null) {
  const id = `sim_${phone}_${type}`
  if (phone.endsWith('0000')) return { id, status: 'failed', data: null }
  if (type === 'bank_account') {
    return {
      id, status: 'successful',
      // Ends in 1193: the sandbox ₹1 bank check passes. HDFC0001330 is the sandbox's test branch.
      data: { account_holder_name: NAME, account_number: `5010${phone.slice(2, 8)}1193`, ifsc_code: 'HDFC0001330', type: 'savings' },
    }
  }
  return {
    id, status: 'successful',
    data: {
      name: nameSent || NAME,
      date_of_birth: '1990-05-15',
      gender: 'male',
      pan: pan(phone),
      aadhaar_last_4: phone.slice(-4),
      income_slab: 'above_5lakh_upto_10lakh',
      occupation: 'private_sector_service',
      addresses: [
        { line: 'Flat 12, Lake View Apartments, MG Road, Andheri East, Mumbai', state: 'MH', pincode: '400069', reported_date: '2026-06-30' },
        { line: 'House 4, Shivaji Nagar, Pune', state: 'MH', pincode: '411005', reported_date: '2024-01-15' },
      ],
      email_addresses: [{ email: `lookup.${phone.slice(-4)}@example.com`, reported_date: '2026-06-30' }],
    },
  }
}
