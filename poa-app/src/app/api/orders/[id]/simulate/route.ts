import { z } from 'zod'
import { body, handle, ok } from '@/lib/http'
import { purchaseView, simulatePayment } from '@/lib/purchases'
import { requireUser } from '@/lib/session'

/** POST — sandbox only: mark the order's payment SUCCESS or FAILED (POST /api/pg/simulate/payments/:id). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  const { id } = await ctx.params
  const { status } = await body(req, z.object({ status: z.enum(['SUCCESS', 'FAILED']) }))
  await simulatePayment(user, id, status)
  return ok({ order: await purchaseView(user, id) })
})
