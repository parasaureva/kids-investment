import { userDataDb } from '@/lib/db'
import { handle, ok } from '@/lib/http'
import { lookupPrefill, lookupState, refreshLookups } from '@/lib/lookups'
import { requireUser } from '@/lib/session'

// "Fetch my details" (src/lib/lookups.ts, Cybrilla Lookup APIs). The lookups start at login (consent boxes on /login).
// GET — asks Cybrilla about pending lookups (and starts the details lookup once the bank lookup gives a name), then
//       returns each one's status and the fetched details mapped to the sign-up screens' fields
//       ({ offer, customer, bank, needs_name, prefill }). Every sign-up screen reads this to pre-fill.
export const GET = handle(async () => {
  let user = await requireUser()
  await refreshLookups(user)
  user = (await (await userDataDb()).collection('users').findOne({ _id: user._id }))!
  return ok({ ...(await lookupState(user)), prefill: await lookupPrefill(user) })
})
