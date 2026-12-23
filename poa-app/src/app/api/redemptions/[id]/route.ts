import { handle, ok } from '@/lib/http'
import { redemptionView } from '@/lib/redemptions'
import { requireUser } from '@/lib/session'

/** GET — one redemption, up to date with FinPrim. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  return ok({ redemption: await redemptionView(user, (await ctx.params).id) })
})
