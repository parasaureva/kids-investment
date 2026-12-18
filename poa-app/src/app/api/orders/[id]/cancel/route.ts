import { handle, ok } from '@/lib/http'
import { cancelPurchase, purchaseView } from '@/lib/purchases'
import { requireUser } from '@/lib/session'

/** POST — cancel an order the investor hasn't confirmed yet (POST /v2/mf_purchases/:id/cancel). */
export const POST = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  const { id } = await ctx.params
  await cancelPurchase(user, id)
  return ok({ order: await purchaseView(user, id) })
})
