import type { WithId, Document } from 'mongodb'
import { hasAbout } from './about'

const maskPan = (pan?: string) => (pan ? `${pan.slice(0, 3)}XX****${pan.slice(-1)}` : null)

/** What the app sees about the logged-in user. `can_invest` gates the Invest / Start SIP buttons. */
export function publicUser(u: WithId<Document>) {
  return {
    id: u._id.toString(),
    phone: u.phone,
    onboarding_stage: u.onboarding_stage,
    kyc_status: u.kyc_status,
    kyc_readiness_code: u.kyc_readiness_code ?? null,
    pan: maskPan(u.pan),
    name: u.name ?? null,
    date_of_birth: u.date_of_birth ?? null,
    email: u.email ?? null,
    has_bank_account: Boolean(u.default_bank_account_id),
    /** "Fetch my details" (consent boxes on /login): null until the user fetches or skips. */
    lookup_offer: (u.lookup_offer ?? null) as 'fetched' | 'skipped' | null,
    /** "About you" (/about) answered (src/lib/about.ts). */
    has_about: hasAbout(u),
    can_invest: u.onboarding_stage === 'READY',
  }
}

/** The next screen to show, from the onboarding stage. */
export function nextStep(u: WithId<Document>) {
  switch (u.onboarding_stage) {
    case 'PHONE_VERIFIED': return 'browse (start KYC when the user taps Invest): POST /api/kyc/start'
    case 'KYC_STARTED':
      if (u.kyc_status === 'NOT_STARTED') return 'fix the PAN details: POST /api/kyc/start'
      if (u.kyc_status !== 'NOT_COMPLIANT' && u.kyc_status !== 'FORM_IN_PROGRESS') return 'check KYC result: GET /api/kyc/status'
      return !u.default_bank_account_id ? 'add a bank account: POST /api/bank-accounts'
        : 'About you, then the KYC form: POST /api/about, POST/PATCH/GET /api/kyc/form'
    case 'KYC_SUBMITTED': return 'wait for KRA approval: POST /api/kyc/recheck'
    case 'KYC_VERIFIED': return !u.default_bank_account_id ? 'add a bank account: POST /api/bank-accounts'
      : !hasAbout(u) ? 'About you: POST /api/about'
      : 'nominee and investment account on FinPrim: GET /api/onboarding, then POST /api/onboarding/{nominee,finish}'
    case 'READY': return 'invest'
    default: return null
  }
}
