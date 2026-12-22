import { handle, ok } from '@/lib/http'
import { dropWaitingCustomer } from '@/lib/lookups'
import { requireUser } from '@/lib/session'

// POST /api/lookups/skip — "Fill in myself" on the KYC screen's name question: the waiting details lookup is dropped.
export const POST = handle(async () => {
  const user = await requireUser()
  await dropWaitingCustomer(user)
  return ok({ skipped: true })
})
