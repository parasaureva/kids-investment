import { handle, ok } from '@/lib/http'
import { swpView } from '@/lib/swps'
import { requireUser } from '@/lib/session'

/** GET — one SWP with its instalments, up to date with FinPrim. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  return ok({ swp: await swpView(user, (await ctx.params).id) })
})
