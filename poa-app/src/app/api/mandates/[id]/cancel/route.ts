import { handle, ok } from '@/lib/http'
import { cancelMandate, mandateOf } from '@/lib/sips'
import { requireUser } from '@/lib/session'

/** POST — cancels the mandate (POST /api/pg/mandates/:id/cancel). Refused while a SIP still pays from it. */
export const POST = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  const { id } = await ctx.params
  await cancelMandate(user, id)
  return ok({ mandate: await mandateOf(user, id) })
})
