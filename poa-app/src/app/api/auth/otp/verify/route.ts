import { z } from 'zod'
import { appDb } from '@/lib/db'
import { body, handle, ok } from '@/lib/http'
import { isValidPhone, PHONE_ERROR, verifyOtp } from '@/lib/otp'
import { startSession } from '@/lib/session'
import { nextStep, publicUser } from '@/lib/users'

// Step 2: OTP (auto-filled on the phone) → user row is created on first login, session cookie is set.
const Body = z.object({
  phone: z.string().transform((p) => p.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, ''))
    .pipe(z.string().refine(isValidPhone, PHONE_ERROR)),
  otp: z.string().regex(/^\d{6}$/, 'OTP is 6 digits'),
})

export const POST = handle(async (req: Request) => {
  const { phone, otp } = await body(req, Body)
  await verifyOtp(phone, otp)

  const now = new Date()
  const user = await (await appDb()).collection('users').findOneAndUpdate(
    { phone },
    {
      $set: { last_login_at: now, updated_at: now },
      $setOnInsert: { phone, phone_verified_at: now, onboarding_stage: 'PHONE_VERIFIED', kyc_status: 'NOT_STARTED', created_at: now },
    },
    { upsert: true, returnDocument: 'after' },
  )
  await startSession(user!._id)
  return ok({ user: publicUser(user!), next_step: nextStep(user!) })
})
