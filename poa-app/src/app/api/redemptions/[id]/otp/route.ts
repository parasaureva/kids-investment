import { clientIp, handle, ok } from '@/lib/http'
import { sendRedemptionOtp } from '@/lib/redemptions'
import { requireUser } from '@/lib/session'

/** POST — sends the consent OTP to the investor's own mobile (once FinPrim has reviewed the redemption). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  return ok(await sendRedemptionOtp(user, (await ctx.params).id, clientIp(req)))
})
