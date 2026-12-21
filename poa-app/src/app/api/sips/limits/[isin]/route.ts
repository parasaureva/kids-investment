import { ApiError, handle, ok } from '@/lib/http'
import { sipLimits } from '@/lib/sips'
import { requireUser } from '@/lib/session'

/** GET — whether this fund allows SIPs, its limits per frequency (FinPrim's sip thresholds) and the user's approved mandates. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ isin: string }> }) => {
  const user = await requireUser()
  const { isin } = await ctx.params
  if (!/^IN[A-Z0-9]{10}$/.test(isin)) throw new ApiError(400, 'bad_isin', 'ISIN looks like INF179K01XX9')
  return ok(await sipLimits(user, isin))
})
