import { z } from 'zod'
import { body, handle, ok } from '@/lib/http'
import { skipSwp, swpView } from '@/lib/swps'
import { requireUser } from '@/lib/session'

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use yyyy-mm-dd')

/** POST — skip the instalments between two dates (POST /v2/mf_redemption_plans/:id/skip_instructions). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser()
  const { id } = await ctx.params
  const { from, to } = await body(req, z.object({ from: day, to: day }).refine((b) => b.to > b.from, { message: 'The end date must be after the start', path: ['to'] }))
  await skipSwp(user, id, from, to)
  return ok({ swp: await swpView(user, id) })
})
