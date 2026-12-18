import { z } from 'zod'
import { body, clientIp, handle, ok } from '@/lib/http'
import { listPurchases, placePurchase, purchaseView } from '@/lib/purchases'
import { requireUser } from '@/lib/session'

// Lumpsum orders through FinPrim (src/lib/purchases.ts). Saved in poa_app.fp_purchases with source "app".
const Body = z.object({
  isin: z.string().regex(/^IN[A-Z0-9]{10}$/, 'ISIN looks like INF179K01XX9'),
  amount: z.number().int('Enter whole rupees').positive('Enter an amount'),
})

/** POST — place a lumpsum order (POST /v2/mf_purchases). FinPrim reviews it next; the order page follows it. */
export const POST = handle(async (req: Request) => {
  const user = await requireUser()
  const id = await placePurchase(user, await body(req, Body), clientIp(req))
  return ok({ order: await purchaseView(user, id) }, 201)
})

/** GET — the user's orders, newest first. */
export const GET = handle(async () => {
  const user = await requireUser()
  return ok({ orders: await listPurchases(user) })
})
