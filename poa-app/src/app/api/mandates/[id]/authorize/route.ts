import { handle, ok } from '@/lib/http'
import { authorizeMandate, mandateOf } from '@/lib/sips'
import { requireUser } from '@/lib/session'

/** POST — the UPI Autopay approval link for a CREATED mandate (POST /api/pg/payments/emandate/auth). */
export const POST = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  const { id } = await ctx.params
  const { url } = await authorizeMandate(user, id)
  return ok({ url, mandate: await mandateOf(user, id) })
})
