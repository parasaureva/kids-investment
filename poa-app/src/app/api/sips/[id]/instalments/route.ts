import { handle, ok } from '@/lib/http'
import { createInstalmentNow, sipView } from '@/lib/sips'
import { requireUser } from '@/lib/session'

/** POST — sandbox only: FinPrim makes the SIP's next instalment now (POST /v2/mf_purchases {plan}); it is then debited. */
export const POST = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  const { id } = await ctx.params
  const { problems } = await createInstalmentNow(user, id)
  return ok({ sip: await sipView(user, id, problems) })
})
