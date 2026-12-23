import { z } from 'zod'
import { body, clientIp, handle, ok } from '@/lib/http'
import { listRedemptions, placeRedemption, redemptionView } from '@/lib/redemptions'
import { requireUser } from '@/lib/session'

// Redemptions through FinPrim (src/lib/redemptions.ts). Saved in poa_app.fp_redemptions with source "app".
const Body = z.object({
  isin: z.string().regex(/^IN[A-Z0-9]{10}$/, 'ISIN looks like INF179K01XX9'),
  folio_number: z.string().trim().min(1, 'Choose a folio').max(40),
  amount: z.number().int('Enter whole rupees').positive('Enter an amount').optional(),
  units: z.number().positive('Enter the units').optional(),
  all: z.literal(true).optional(),
}).refine((b) => [b.amount, b.units, b.all].filter((x) => x !== undefined).length === 1, { message: 'Send one of amount, units or all', path: ['amount'] })

/** POST — redeem an amount, units, or everything (POST /v2/mf_redemptions). FinPrim reviews it next; then the OTP. */
export const POST = handle(async (req: Request) => {
  const user = await requireUser()
  const id = await placeRedemption(user, await body(req, Body), clientIp(req))
  return ok({ redemption: await redemptionView(user, id) }, 201)
})

/** GET — the user's redemptions and SWP instalments, newest first. */
export const GET = handle(async () => {
  const user = await requireUser()
  return ok({ redemptions: await listRedemptions(user) })
})
