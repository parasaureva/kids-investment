import { z } from 'zod'
import { body, handle, ok } from '@/lib/http'
import { mandateOf, simulateMandate } from '@/lib/sips'
import { requireUser } from '@/lib/session'

/** POST — sandbox only: approve or reject the mandate as the UPI app would (POST /api/pg/simulate/mandates/:id). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  const { id } = await ctx.params
  const { status } = await body(req, z.object({ status: z.enum(['APPROVED', 'REJECTED']) }))
  await simulateMandate(user, id, status)
  return ok({ mandate: await mandateOf(user, id) })
})
