import { clientIp, handle, ok } from '@/lib/http'
import { sendConsentOtp } from '@/lib/purchases'
import { requireUser } from '@/lib/session'

/** POST — sends the order-consent OTP to the investor's own mobile (once FinPrim has reviewed the order). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  return ok(await sendConsentOtp(user, (await ctx.params).id, clientIp(req)))
})
