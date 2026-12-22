import { z } from 'zod'
import { userDataDb } from '@/lib/db'
import { body, clientIp, handle, ok } from '@/lib/http'
import { startFromLogin } from '@/lib/lookups'
import { isValidPhone, PHONE_ERROR, verifyOtp } from '@/lib/otp'
import { startSession } from '@/lib/session'
import { nextStep, publicUser } from '@/lib/users'

// Step 2: OTP (auto-filled on the phone) → user row is created on first login, session cookie is set.
const Body = z.object({
  phone: z.string().transform((p) => p.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, ''))
    .pipe(z.string().refine(isValidPhone, PHONE_ERROR)),
  otp: z.string().regex(/^\d{6}$/, 'OTP is 6 digits'),
  // "Fetch my details" consent boxes on /login (src/lib/lookups.ts). Only used for a new user.
  customer_consent: z.boolean().optional(),
  bank_consent: z.boolean().optional(),
})

export const POST = handle(async (req: Request) => {
  const { phone, otp, customer_consent, bank_consent } = await body(req, Body)
  await verifyOtp(phone, otp)

  const now = new Date()
  const user = await (await userDataDb()).collection('users').findOneAndUpdate(
    { phone },
    {
      $set: { last_login_at: now, updated_at: now },
      $setOnInsert: { phone, phone_verified_at: now, onboarding_stage: 'PHONE_VERIFIED', kyc_status: 'NOT_STARTED', created_at: now },
    },
    { upsert: true, returnDocument: 'after' },
  )
  await startSession(user!._id)
  try {
    await startFromLogin(user!, { customer: Boolean(customer_consent), bank: Boolean(bank_consent) }, clientIp(req))
  } catch (e) { console.error('lookups at login:', (e as Error).message) }
  return ok({ user: publicUser(user!), next_step: nextStep(user!) })
})
