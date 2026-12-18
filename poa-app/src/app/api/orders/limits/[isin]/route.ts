import { userDataDb } from '@/lib/db'
import { handle, ok } from '@/lib/http'
import { purchaseLimits } from '@/lib/purchases'
import { requireUser } from '@/lib/session'
import { bankView } from '@/lib/bank'

/** GET — what the invest screen needs: whether the fund can be bought here, FinPrim's amount limits, the bank that pays. */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ isin: string }> }) => {
  const user = await requireUser()
  const { isin } = await ctx.params
  const bank = user.default_bank_account_id
    ? await (await userDataDb()).collection('bank_accounts').findOne({ _id: user.default_bank_account_id, user_id: user._id }) : null
  return ok({ ...(await purchaseLimits(user, isin)), bank_account: bank ? bankView(bank) : null })
})
