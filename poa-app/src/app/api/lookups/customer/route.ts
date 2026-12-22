import { z } from 'zod'
import { userDataDb } from '@/lib/db'
import { body, handle, ok } from '@/lib/http'
import { lookupPrefill, lookupState, startCustomer } from '@/lib/lookups'
import { requireUser } from '@/lib/session'

// POST /api/lookups/customer { name } — the KYC screen's name question: the user ticked the details box at login but the
// bank lookup gave no name, so the details lookup starts with the name they type (consent from login).
const Body = z.object({ name: z.string().trim().min(2, 'Enter your full name').max(70).regex(/^[A-Za-z .]+$/, 'Letters only') })

export const POST = handle(async (req: Request) => {
  const user = await requireUser()
  const { name } = await body(req, Body)
  const state = await lookupState(user)
  if (!state.needs_name) return ok({ ...state, prefill: await lookupPrefill(user) })
  await startCustomer(user, name)
  const fresh = (await (await userDataDb()).collection('users').findOne({ _id: user._id }))!
  return ok({ ...(await lookupState(fresh)), prefill: await lookupPrefill(fresh) })
})
