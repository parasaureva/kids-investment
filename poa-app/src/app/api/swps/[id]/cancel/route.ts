import { handle, ok } from '@/lib/http'
import { cancelSwp, swpView } from '@/lib/swps'
import { requireUser } from '@/lib/session'

/** POST — stops the SWP (POST /v2/mf_redemption_plans/:id/cancel). */
export const POST = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  const { id } = await ctx.params
  await cancelSwp(user, id)
  return ok({ swp: await swpView(user, id) })
})
