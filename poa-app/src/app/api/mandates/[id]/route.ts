import { handle, ok } from '@/lib/http'
import { mandateOf } from '@/lib/sips'
import { requireUser } from '@/lib/session'

/** GET — one mandate, brought up to date with FinPrim (GET /api/pg/mandates/:id). */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  return ok({ mandate: await mandateOf(user, (await ctx.params).id) })
})
