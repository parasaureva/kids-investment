import { z } from 'zod'
import { body, clientIp, handle, ok } from '@/lib/http'
import { createSwp, listSwps, swpView } from '@/lib/swps'
import { requireUser } from '@/lib/session'

// SWPs through FinPrim (src/lib/swps.ts), monthly only. Saved in poa_app.fp_redemption_plans with source "app".
const Body = z.object({
  isin: z.string().regex(/^IN[A-Z0-9]{10}$/, 'ISIN looks like INF179K01XX9'),
  folio_number: z.string().trim().min(1, 'Choose a folio').max(40),
  amount: z.number().int('Enter whole rupees').positive('Enter an amount'),
  installment_day: z.number().int().min(1, 'Pick a day between 1 and 28').max(28, 'Pick a day between 1 and 28'),
  number_of_installments: z.number().int('Enter a whole number').positive('Enter the number of instalments'),
})

/** POST — start an SWP (POST /v2/mf_redemption_plans). FinPrim reviews it next; then the OTP. */
export const POST = handle(async (req: Request) => {
  const user = await requireUser()
  const id = await createSwp(user, await body(req, Body), clientIp(req))
  return ok({ swp: await swpView(user, id) }, 201)
})

/** GET — the user's SWPs, newest first. */
export const GET = handle(async () => {
  const user = await requireUser()
  return ok({ swps: await listSwps(user) })
})
