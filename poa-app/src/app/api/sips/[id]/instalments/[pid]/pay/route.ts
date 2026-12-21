import { handle, ok } from '@/lib/http'
import { payInstalment, sipView } from '@/lib/sips'
import { requireUser } from '@/lib/session'

/** POST — debit this instalment from the SIP's mandate now (POST /api/pg/payments/nach). */
export const POST = handle(async (_req: Request, ctx: { params: Promise<{ id: string; pid: string }> }) => {
  const user = await requireUser()
  const { id, pid } = await ctx.params
  await payInstalment(user, id, pid)
  return ok({ sip: await sipView(user, id) })
})
