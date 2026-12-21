import { handle, ok } from '@/lib/http'
import { sipView } from '@/lib/sips'
import { requireUser } from '@/lib/session'

/** GET — one SIP with its instalments, up to date with FinPrim; unpaid instalments are debited from the mandate. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  return ok({ sip: await sipView(user, (await ctx.params).id) })
})
