import { referencesDb } from '@/lib/db'
import { fundCardFromRow, purchaseRules } from '@/lib/funds'
import { ApiError, handle, ok } from '@/lib/http'
import { fundAvailability } from '@/lib/purchases'

// Fund page by ISIN: the poa_references.fp_funds row, i.e. FinPrim's Fund Scheme V2 object (src/lib/fund-sync.ts), with its
// thresholds (lumpsum, SIP, SWP, STP, switch, withdrawal). Not stored there: Invest is checked live on FinPrim
// (fundAvailability), and the cut-off time for the invest note comes from Treasury's scheme_master.
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ isin: string }> }) => {
  const { isin } = await ctx.params
  if (!/^IN[A-Z0-9]{10}$/.test(isin)) throw new ApiError(400, 'bad_isin', 'ISIN looks like INF179K01XX9')
  const row = await (await referencesDb()).collection('fp_funds').findOne({ isin }, { projection: { _id: 0 } })
  if (!row) throw new ApiError(404, 'fund_not_found', 'This fund isn’t available here')
  const [scheme, sale] = await Promise.all([purchaseRules(isin), fundAvailability(isin)])
  return ok({
    fund: {
      ...fundCardFromRow(row),
      scheme_name: row.mf_scheme_name ?? null,
      idcw_option: row.idcw_option ?? null,
      thresholds: row.thresholds ?? [],
      purchasable: sale.available,
      not_purchasable_reason: sale.reason,
      rules: { cutoff_time: scheme?.cutoff_time ?? null },
    },
  })
})
