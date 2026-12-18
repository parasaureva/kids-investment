import { handle, ok } from '@/lib/http'
import { purchaseView } from '@/lib/purchases'
import { requireUser } from '@/lib/session'

/** GET — one order, brought up to date with FinPrim (at most every few seconds); `step` says what the screen shows. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  return ok({ order: await purchaseView(user, (await ctx.params).id) })
})
