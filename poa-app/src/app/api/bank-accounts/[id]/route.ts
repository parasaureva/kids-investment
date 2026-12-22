import { z } from 'zod'
import { bankView, findOwnAccount, refreshBankCheck } from '@/lib/bank'
import { userDataDb } from '@/lib/db'
import { ApiError, body, handle, ok } from '@/lib/http'
import { requireUser } from '@/lib/session'
import { nextStep, publicUser } from '@/lib/users'

type Ctx = { params: Promise<{ id: string }> }

/** GET — poll verification: GET /poa/pre_verifications/:id. When verified, it becomes the default account. */
export const GET = handle(async (_req: Request, ctx: Ctx) => {
  const user = await requireUser()
  const account = await refreshBankCheck(user, await findOwnAccount(user._id, (await ctx.params).id))
  const fresh = (await (await userDataDb()).collection('users').findOne({ _id: user._id }))!
  return ok({ bank_account: bankView(account), user: publicUser(fresh), next_step: nextStep(fresh) })
})

const Body = z.object({
  preferred_payment_mode: z.enum(['NETBANKING', 'UPI']).optional(),
  is_default: z.literal(true).optional(),
})

/** PATCH — change the preferred payment mode or make this the default account. No POA call. */
export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const user = await requireUser()
  const account = await findOwnAccount(user._id, (await ctx.params).id)
  const input = await body(req, Body)
  const db = await userDataDb()
  if (input.is_default) {
    if (account.verification_status !== 'verified') throw new ApiError(409, 'not_verified', 'Only a verified account can be the default')
    await db.collection('bank_accounts').updateMany({ user_id: user._id }, { $set: { is_default: false } })
    await (await userDataDb()).collection('users').updateOne({ _id: user._id }, { $set: { default_bank_account_id: account._id, updated_at: new Date() } })
  }
  const updated = await db.collection('bank_accounts').findOneAndUpdate({ _id: account._id }, {
    $set: {
      ...(input.preferred_payment_mode ? { preferred_payment_mode: input.preferred_payment_mode } : {}),
      ...(input.is_default ? { is_default: true } : {}),
      updated_at: new Date(),
    },
  }, { returnDocument: 'after' })
  return ok({ bank_account: bankView(updated!) })
})
