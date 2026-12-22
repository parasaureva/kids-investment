import { appDb } from '@/lib/db'
import { ApiError, handle } from '@/lib/http'
import { poaLookup } from '@/lib/poa-lookups'
import { requireUser } from '@/lib/session'

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** GET — fetch the current status/result for a lookup created by this signed-in user. */
export const GET = handle(async (_req: Request, ctx: Ctx) => {
  const user = await requireUser()
  const { kind, id } = await ctx.params
  if (kind !== 'bank-account' && kind !== 'customer-data') throw new ApiError(404, 'not_found', 'Unknown lookup type')
  const prefix = kind === 'bank-account' ? 'bal_' : 'cdl_'
  if (!id.startsWith(prefix)) throw new ApiError(404, 'lookup_not_found', 'Lookup not found')
  const owned = await (await appDb()).collection('poa_lookup_requests').findOne({ user_id: user._id, lookup_id: id, kind })
  if (!owned) throw new ApiError(404, 'lookup_not_found', 'Lookup not found')

  const endpoint = kind === 'bank-account' ? '/v2/bank_account_lookups' : '/v2/customer_data_lookups'
  const lookup = await poaLookup<unknown>('GET', `${endpoint}/${encodeURIComponent(id)}`)
  return Response.json({ lookup }, { headers: { 'Cache-Control': 'no-store' } })
})
