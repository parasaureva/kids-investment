import { z } from 'zod'
import { body, clientIp, handle, ok } from '@/lib/http'
import { createSip, listSips, sipView, SIP_FREQUENCIES } from '@/lib/sips'
import { requireUser } from '@/lib/session'

// SIPs through FinPrim (src/lib/sips.ts). Saved in poa_app.fp_purchase_plans with source "app".
const Body = z.object({
  isin: z.string().regex(/^IN[A-Z0-9]{10}$/, 'ISIN looks like INF179K01XX9'),
  frequency: z.enum(SIP_FREQUENCIES),
  amount: z.number().int('Enter whole rupees').positive('Enter an amount'),
  installment_day: z.number().int().min(1).max(28).nullish(),
  number_of_installments: z.number().int('Enter a whole number').positive('Enter the number of instalments'),
  mandate_id: z.number().int().positive('Choose a mandate'),
})

/** POST — start a SIP (POST /v2/mf_purchase_plans). FinPrim reviews it next; the SIP page takes the OTP consent. */
export const POST = handle(async (req: Request) => {
  const user = await requireUser()
  const id = await createSip(user, await body(req, Body), clientIp(req))
  return ok({ sip: await sipView(user, id) }, 201)
})

/** GET — the user's SIPs, newest first. */
export const GET = handle(async () => {
  const user = await requireUser()
  return ok({ sips: await listSips(user) })
})
