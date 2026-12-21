import { z } from 'zod'
import { body, clientIp, handle, ok } from '@/lib/http'
import { confirmSip, sipView } from '@/lib/sips'
import { requireUser } from '@/lib/session'

/** POST — OTP → consent → PATCH /v2/mf_purchase_plans {state: confirmed, consent}. The SIP then goes active. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  const { id } = await ctx.params
  const { otp } = await body(req, z.object({ otp: z.string().regex(/^\d{6}$/, 'Enter the 6-digit OTP') }))
  await confirmSip(user, id, otp, clientIp(req))
  return ok({ sip: await sipView(user, id) })
})
