import { z } from 'zod'
import { body, clientIp, handle, ok } from '@/lib/http'
import { confirmPurchase, purchaseView } from '@/lib/purchases'
import { requireUser } from '@/lib/session'

const Body = z.object({
  otp: z.string().regex(/^\d{6}$/, 'Enter the 6-digit OTP').optional(),
  pay_with: z.discriminatedUnion('type', [
    z.object({ type: z.literal('uri') }),
    z.object({ type: z.literal('collect'), vpa: z.string().trim().regex(/^[\w.-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/, 'Enter a UPI ID like name@bank') }),
  ]).default({ type: 'uri' }),
})

/** POST — OTP consent → FinPrim consent → UPI payment → confirm. Running it again finishes an order stopped part-way. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  const { id } = await ctx.params
  await confirmPurchase(user, id, await body(req, Body), clientIp(req))
  return ok({ order: await purchaseView(user, id) })
})
