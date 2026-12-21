import { z } from 'zod'
import { body, handle, ok } from '@/lib/http'
import { CANCEL_REASONS, cancelSip, sipView } from '@/lib/sips'
import { requireUser } from '@/lib/session'

const Body = z.object({
  cancellation_code: z.enum(Object.keys(CANCEL_REASONS) as [string, ...string[]]),
  reason: z.string().trim().max(200).optional(),
}).refine((b) => b.cancellation_code !== 'custom_reason' || Boolean(b.reason), { message: 'Write the reason', path: ['reason'] })

/** POST — cancels the SIP with one of FinPrim's cancellation codes (POST /v2/mf_purchase_plans/cancel). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  const { id } = await ctx.params
  const b = await body(req, Body)
  await cancelSip(user, id, b.cancellation_code, b.reason)
  return ok({ sip: await sipView(user, id) })
})
