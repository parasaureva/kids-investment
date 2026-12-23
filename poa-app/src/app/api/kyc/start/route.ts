import { z } from 'zod'
import { userDataDb } from '@/lib/db'
import { ApiError, body, clientIp, handle, ok } from '@/lib/http'
import { dropBankChecks } from '@/lib/bank'
import { recordConsent } from '@/lib/consents'
import { advanceStage, startKycCheck } from '@/lib/kyc'
import { requireUser } from '@/lib/session'

// User taps Invest → "Complete KYC" → consent + PAN, name (as on PAN), date of birth, email.
// Saves them on the user, then starts the POA check: POST /poa/pre_verifications
// https://poa.cybrilla.com/docs/additional-apis/pre-verifications#create-pre-verification-api
const Body = z.object({
  pan: z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'PAN looks like ABCDE1234F'),
  name: z.string().trim().min(2).max(70).regex(/^[A-Za-z .]+$/, 'Name as on PAN, letters only'),
  date_of_birth: z.iso.date('Use YYYY-MM-DD'),
  email: z.email().optional(),
  consent: z.literal(true, 'Consent is required to check KYC'),
})

export const POST = handle(async (req: Request) => {
  const user = await requireUser()
  const input = await body(req, Body)
  if (user.kyc_status === 'VERIFIED' && user.pan && user.pan !== input.pan) {
    throw new ApiError(409, 'kyc_already_verified', 'KYC is already verified with another PAN')
  }
  const taken = await (await userDataDb()).collection('users').findOne({ pan: input.pan, _id: { $ne: user._id } })
  if (taken) throw new ApiError(409, 'pan_in_use', 'This PAN is linked to another mobile number')

  await recordConsent(user._id, 'kyc_data_consent', clientIp(req))
  // Starting over after a failed / expired KYC form: forget that form so a new one can be created.
  const lastForm = user.latest_kyc_form_id
    ? await (await userDataDb()).collection('kyc_details').findOne({ kyc_form_id: user.latest_kyc_form_id }, { projection: { status: 1 } })
    : null
  const dropForm = lastForm && ['failed', 'expired'].includes(lastForm.status)
  const updated = await (await userDataDb()).collection('users').findOneAndUpdate(
    { _id: user._id },
    {
      ...(dropForm ? { $unset: { latest_kyc_form_id: '' } } : {}),
      $set: {
        pan: input.pan, name: input.name, date_of_birth: input.date_of_birth, email: input.email ?? user.email ?? null,
        onboarding_stage: advanceStage(user.onboarding_stage, 'KYC_STARTED'), updated_at: new Date(),
      },
    },
    { returnDocument: 'after' },
  )
  // Bank accounts are verified against the PAN and name: a check made with the old ones no longer counts.
  const changed = user.pan && (user.pan !== input.pan || String(user.name ?? '').toLowerCase() !== input.name.toLowerCase())
  if (changed && user.kyc_status !== 'VERIFIED') await dropBankChecks(user._id)
  const pv = await startKycCheck(updated!)
  return ok({ pre_verification_id: pv.id, status: pv.status, next_step: 'poll GET /api/kyc/status until next is not wait_for_check' }, 201)
})
