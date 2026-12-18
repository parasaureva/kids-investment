import type { WithId, Document } from 'mongodb'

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
    can_invest: u.onboarding_stage === 'READY',
  }
}

/** The next screen to show, from the onboarding stage. */
export function nextStep(u: WithId<Document>) {
  switch (u.onboarding_stage) {
    case 'PHONE_VERIFIED': return 'browse (start KYC when the user taps Invest): POST /api/kyc/start'
    case 'KYC_STARTED':
      return u.kyc_status === 'NOT_COMPLIANT' || u.kyc_status === 'FORM_IN_PROGRESS'
        ? 'complete the KYC form: POST/PATCH/GET /api/kyc/form'
        : 'check KYC result: GET /api/kyc/status'
    case 'KYC_SUBMITTED': return 'wait for KRA approval: POST /api/kyc/recheck'
    case 'KYC_VERIFIED': return u.default_bank_account_id
      ? 'set up the investor on FinPrim: GET /api/onboarding, then POST /api/onboarding/{details,address,nominee,finish}'
      : 'add a bank account: POST /api/bank-accounts'
    case 'READY': return 'invest'
    default: return null
  }
}
