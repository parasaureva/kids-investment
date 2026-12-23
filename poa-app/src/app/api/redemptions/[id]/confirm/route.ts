import { z } from 'zod'
import { body, clientIp, handle, ok } from '@/lib/http'
import { confirmRedemption, redemptionView } from '@/lib/redemptions'
import { requireUser } from '@/lib/session'

/** POST — OTP → consent → PATCH /v2/mf_redemptions {state: confirmed, consent}. FinPrim then sends it to the fund house. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  const { id } = await ctx.params
  const { otp } = await body(req, z.object({ otp: z.string().regex(/^\d{6}$/, 'Enter the 6-digit OTP') }))
  await confirmRedemption(user, id, otp, clientIp(req))
  return ok({ redemption: await redemptionView(user, id) })
})
