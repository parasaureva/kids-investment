import { z } from 'zod'
import { body, handle, ok } from '@/lib/http'
import { createMandate, listMandates, mandateOf } from '@/lib/sips'
import { requireUser } from '@/lib/session'

// UPI Autopay mandates for SIPs (src/lib/sips.ts). Saved in poa_app.fp_mandates with source "app".

/** GET — the user's mandates on their payout bank account, newest first. */
export const GET = handle(async () => {
  const user = await requireUser()
  return ok({ mandates: await listMandates(user) })
})

/** POST — a new UPI Autopay mandate (POST /api/pg/mandates). Next: POST /api/mandates/[id]/authorize. */
export const POST = handle(async (req: Request) => {
  const user = await requireUser()
  const { limit } = await body(req, z.object({ limit: z.number().int('Enter whole rupees') }))
  const id = await createMandate(user, limit)
  return ok({ mandate: await mandateOf(user, id) }, 201)
})
