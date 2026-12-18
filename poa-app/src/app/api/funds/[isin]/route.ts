import { mfDataDb } from '@/lib/db'
import { AMFI_FIELDS, fundCard, fundExtras, LISTED, navHistory, purchaseRules } from '@/lib/funds'
import { ApiError, handle, ok } from '@/lib/http'
import { finprimOnlyFund, fundAvailability } from '@/lib/purchases'

// Fund detail by ISIN: surplo's amfi_data (name, category, returns) + scheme_master (purchase rules)
// + scheme_details (AUM, expense ratio, risk, …) + daily NAV history. Read-only.
// Whether it can be bought here comes from FinPrim (on the gateway, active, Regular plan): src/lib/purchases.ts.
// An ISIN surplo's list doesn't have (it lists Growth plans only, e.g. the IDCW test ISIN INF109K01423) but FinPrim does
// gets a basic page from FinPrim's details, so it can still be ordered.
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ isin: string }> }) => {
  const { isin } = await ctx.params
  if (!/^IN[A-Z0-9]{10}$/.test(isin)) throw new ApiError(400, 'bad_isin', 'ISIN looks like INF179K01XX9')
  const a = await (await mfDataDb()).collection('amfi_data').findOne({ ...LISTED, isin_growth: isin }, { projection: AMFI_FIELDS })
  if (!a) {
    const only = await finprimOnlyFund(isin)
    if (!only) throw new ApiError(404, 'fund_not_found', 'No listed fund with this ISIN')
    return ok({ fund: only, nav_history: [] })
  }
  const [rules, extras, history, sale] = await Promise.all([purchaseRules(isin), fundExtras(isin), navHistory(isin, 2000), fundAvailability(isin)])
  return ok({
    fund: {
      ...fundCard(a),
      purchasable: sale.available,
      not_purchasable_reason: sale.reason,
      rules,
      extras,
      risk_stats: { max_drawdown: a.max_dd ?? null, sharpe_3y: a.sharpe_3y ?? null, volatility_3y: a.volatility_3y ?? null },
    },
    nav_history: history,
  })
})

