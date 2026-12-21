import { z } from 'zod'
import { body, handle, ok } from '@/lib/http'
import { simulateInstalmentPayment, sipView } from '@/lib/sips'
import { requireUser } from '@/lib/session'

/** POST — sandbox only: mark the instalment's mandate debit SUCCESS or FAILED (POST /api/pg/simulate/payments/:id). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string; pid: string }> }) => {
  const user = await requireUser()
  const { id, pid } = await ctx.params
  const { status } = await body(req, z.object({ status: z.enum(['SUCCESS', 'FAILED']) }))
  await simulateInstalmentPayment(user, id, pid, status)
  return ok({ sip: await sipView(user, id) })
})
