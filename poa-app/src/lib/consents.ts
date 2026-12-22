import type { ObjectId } from 'mongodb'
import { userDataDb } from './db'

// The exact text the user agrees to. Bump `version` whenever the wording changes; old rows keep the old text.
export const CONSENTS = {
  kyc_data_consent: {
    version: '2026-12-09',
    text: 'I agree and provide my consent to share my PAN, name, date of birth and contact details with Cybrilla ' +
      '(Point of Acceptance) to check my KYC status with the KRAs and, if needed, to submit my KYC.',
  },
  kyc_declarations: {
    version: '2026-12-09',
    text: 'I declare that I am an Indian resident, that the details in this KYC form are true and belong to me, ' +
      'and that I am not debarred from dealing in securities by SEBI or any other authority.',
  },
  bank_verification: {
    version: '2026-12-09',
    text: 'I authorise verification of this bank account (including a ₹1 penny-drop transfer) for my mutual fund ' +
      'investments and redemptions.',
  },
  nominee_opt_out: {
    version: '2026-12-17',
    text: 'I do not wish to nominate anyone for my mutual fund investments. I understand that without a nominee, ' +
      'my legal heirs will have to complete additional formalities to claim the investments.',
  },
  // Cybrilla Lookup APIs (consent boxes on /login). Cybrilla's pre-approved wording with our name: it must not be changed.
  // https://poa.cybrilla.com/docs/additional-apis/lookups#obligations-and-limitations-for-lookup-apis
  customer_data_lookup: {
    version: '2026-12-22',
    text: 'I allow Aureva Wealth to fetch my demographic details using my phone number and name from the credit bureau via Cybrilla and its partners.',
  },
  bank_account_lookup: {
    version: '2026-12-22',
    text: 'I allow Aureva Wealth to fetch my bank account details using my phone number via Cybrilla and its partners.',
  },
  // Agreed with an OTP on every order; FinPrim keeps the per-order record (the purchase's `consent`).
  order_consent: {
    version: '2026-12-17',
    text: 'I confirm the mutual fund orders I place with an OTP sent to my registered mobile number, and authorise ' +
      'Cybrilla and its partners to process them and collect the payment from my registered bank account.',
  },
} as const

export type ConsentType = keyof typeof CONSENTS

/** One row per user + consent type + version: the first acceptance is kept, repeats are ignored. */
export async function recordConsent(userId: ObjectId, type: ConsentType, ip: string | null, at = new Date()) {
  const { text, version } = CONSENTS[type]
  await (await userDataDb()).collection('consents').updateOne(
    { user_id: userId, type, version },
    { $setOnInsert: { user_id: userId, type, text, version, accepted_at: at, ip } },
    { upsert: true },
  )
}
