import type { Document } from 'mongodb'
import { fundsDb } from './db'
import { titleText } from './fund-sync'

// Fund data. The app's fund list and fund pages use poa_references.fp_funds: FinPrim's Fund Scheme V2 object for every
// Treasury scheme_master ISIN FinPrim has (src/lib/fund-sync.ts). purchaseRules (scheme_master) gives the cut-off time.
// LISTED / fundCard (surplo's mf_data.amfi_data) are kept only for the old, unused ONDC order code (src/lib/orders.ts).

export const LISTED = { active: 'yes', empanelled: { $nin: ['No', 'no'] } }

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
export const planOf = (schemePlan: string | undefined) => (/direct/i.test(schemePlan ?? '') ? 'Direct' : 'Regular')

/** Repairs text saved with the wrong encoding in surplo's data, e.g. "Childrenâ€™s" → "Children’s". */
const MOJIBAKE: [string, string][] = [['â€™', '’'], ['â€˜', '‘'], ['â€œ', '“'], ['â€\u009d', '”'], ['â€“', '–'], ['â€”', '—'], ['Â ', ' ']]
export function cleanText<T>(v: T): T {
  if (typeof v !== 'string') return v
  return MOJIBAKE.reduce((s, [bad, good]) => s.split(bad).join(good), v as string).trim() as T
}

export function fundCard(a: Document) {
  return {
    isin: a.isin_growth as string,
    name: cleanText((a.scheme_plan as string) || (a.fund_name as string)),
    fund_name: cleanText(a.fund_name as string),
    fund_house: cleanText(a.fund_house ?? null),
    category: cleanText(a.category ?? null),
    sub_category: cleanText(a.sub_category ?? null),
    plan: planOf(a.scheme_plan),
    nav: num(a.latest_nav) !== null ? { value: a.latest_nav as number, date: (a.latest_nav_date as string) ?? null } : null,
    returns: {
      '1m': num(a.return_1m), '6m': num(a.return_6m), '1y': num(a.return_1y),
      '3y_cagr': num(a.cagr_3y), '5y_cagr': num(a.cagr_5y), since_inception_cagr: num(a.si_cagr),
    },
  }
}

// ── The fund list (poa_references.fp_funds: FinPrim's Fund Scheme V2 object per ISIN, src/lib/fund-sync.ts) ──

type Threshold = { type: string; frequency?: string; amount_min?: number | null; additional_amount_min?: number | null; amount_max?: number | null }
const NO_MAX = 999_999_999
const lumpsumOf = (r: Document) => ((r.thresholds ?? []) as Threshold[]).find((t) => t.type === 'lumpsum')
const optionText = (r: Document) => (r.option === 'growth' ? 'Growth'
  : `IDCW${r.idcw_option ? ` ${titleText(String(r.idcw_option).replace(/_/g, ' '))}` : ''}`)

/** A FinPrim fund (fp_funds row) as the app shows it in the list. Every field comes from FinPrim. */
export function fundCardFromRow(r: Document) {
  const l = lumpsumOf(r)
  const scheme = titleText(String(r.mf_scheme_name ?? r.isin))
  return {
    isin: r.isin as string,
    name: `${scheme} - ${optionText(r)}`,
    fund_house: r.mf_fund_name ? titleText(String(r.mf_fund_name)) : null,
    plan: r.type === 'direct' ? 'Direct' : 'Regular',
    option: (r.option === 'growth' ? 'Growth' : 'IDCW') as 'Growth' | 'IDCW',
    active: r.active === true,
    lumpsum: Boolean(l),
    min_investment: num(l?.amount_min),
    min_additional: num(l?.additional_amount_min),
    max_investment: num(l?.amount_max) && (l!.amount_max as number) < NO_MAX ? (l!.amount_max as number) : null,
    sip: ((r.thresholds ?? []) as Threshold[]).some((t) => t.type === 'sip'),
  }
}

/** Purchase rules from scheme_master. Several rows can share an ISIN; use the purchasable one with the lowest minimum. */
export async function purchaseRules(isin: string) {
  const rows = await (await fundsDb()).collection('scheme_master')
    .find({ isin, purchase_allowed: { $in: ['Y', 'y'] } })
    .project({ _id: 0, scheme_code: 1, min_purchase_amt: 1, addl_purchase_amt: 1, max_purchase_amt: 1, purchase_multiplier: 1,
      sip_flag: 1, swp_flag: 1, stp_flag: 1, switch_flag: 1, redemption_allowed: 1, min_redemption_amt: 1, exit_load: 1,
      lock_in_period: 1, purchase_cutoff_time: 1, exit_load_flag: 1 })
    .toArray()
  if (!rows.length) return null
  const r = rows.sort((x, y) => (x.min_purchase_amt ?? Infinity) - (y.min_purchase_amt ?? Infinity))[0]
  return {
    min_purchase: num(r.min_purchase_amt), min_additional_purchase: num(r.addl_purchase_amt),
    max_purchase: num(r.max_purchase_amt) || null, purchase_multiple: num(r.purchase_multiplier),
    sip_available: rows.some((x) => x.sip_flag === 'Y'), swp_available: rows.some((x) => x.swp_flag === 'Y'),
    stp_available: rows.some((x) => x.stp_flag === 'Y'), switch_available: rows.some((x) => x.switch_flag === 'Y'),
    redemption_allowed: r.redemption_allowed === 'Y', min_redemption: num(r.min_redemption_amt),
    lock_in_days: num(r.lock_in_period) || null, cutoff_time: r.purchase_cutoff_time || null,
    exit_load: (rows.map((x) => cleanText(x.exit_load as string)).find((t) => t && t.trim()) as string | undefined) ?? (r.exit_load_flag === 'N' ? 'None' : null),
  }
}

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
