import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { appDb } from '@/lib/db'
import { ApiError, body, clientIp, handle } from '@/lib/http'
import { poaLookup } from '@/lib/poa-lookups'
import { requireUser } from '@/lib/session'

type Ctx = { params: Promise<{ kind: string }> }
const Input = z.object({
  phone_number: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number'),
  name: z.string().trim().min(1).max(120).optional(),
  consent: z.literal(true, 'Consent is required before requesting a lookup'),
})
const CONSENT = 'I allow Aureva Wealth to fetch my bank account details using my phone number via Cybrilla and its partners.'

/** POST — start a bank-account or customer-data lookup after the investor confirms consent. */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  const user = await requireUser()
  const { kind } = await ctx.params
  if (kind !== 'bank-account' && kind !== 'customer-data') throw new ApiError(404, 'not_found', 'Unknown lookup type')
  const input = await body(req, Input)
  if (kind === 'customer-data' && !input.name) throw new ApiError(400, 'validation_failed', 'Enter the name used for the lookup', { name: ['Name is required'] })
  const ipAddress = clientIp(req)
  if (!ipAddress) throw new ApiError(400, 'ip_address_unavailable', 'Could not determine your IP address for the consent record')

  const sourceRefId = randomUUID()
  const consent = {
    collected_at: new Date().toISOString(), text: CONSENT, mode: 'checkbox',
    ip_address: ipAddress,
  }
  const endpoint = kind === 'bank-account' ? '/v2/bank_account_lookups' : '/v2/customer_data_lookups'
  const request = {
    source_ref_id: sourceRefId,
    phone_number: input.phone_number,
    ...(kind === 'customer-data' ? { name: input.name } : {}),
    consent,
  }
  const lookup = await poaLookup<{ id?: string; status?: string }>('POST', endpoint, request)
  if (!lookup?.id) throw new ApiError(502, 'lookup_invalid_response', 'Cybrilla did not return a lookup ID')

  // Store only ownership and request metadata. The returned PAN, bank account, address, and other PII are not persisted here.
  await (await appDb()).collection('poa_lookup_requests').insertOne({
    user_id: user._id, lookup_id: lookup.id, kind, source_ref_id: sourceRefId,
    created_at: new Date(),
  })
  return Response.json({ lookup }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
})
