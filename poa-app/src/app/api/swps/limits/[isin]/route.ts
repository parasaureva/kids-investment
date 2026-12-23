import { ApiError, handle, ok } from '@/lib/http'
import { swpLimits } from '@/lib/swps'
import { requireUser } from '@/lib/session'

/** GET — whether this fund allows SWPs, its limits (FinPrim's monthly swp threshold) and the user's folios of it. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ isin: string }> }) => {
  const user = await requireUser()
  const { isin } = await ctx.params
  if (!/^IN[A-Z0-9]{10}$/.test(isin)) throw new ApiError(400, 'bad_isin', 'ISIN looks like INF179K01XX9')
  return ok(await swpLimits(user, isin))
})
