import { appDb } from './db'
import { fp } from './finprim'
import { ApiError } from './http'
import { fundNames, setupOf, type Row } from './purchases'

// Phase 4: what the user holds, and the holding a redemption (src/lib/redemptions.ts) or SWP (src/lib/swps.ts) takes money from.
//   GET /api/oms/investment_accounts/:old_id/holdings
//   (https://fintechprimitives.com/docs/api/cybrillapoa/#generate-holdings-report)
// Not stored: value and NAV change daily, so it is read from FinPrim each time (the call itself is in poa_app.poa_api_logs).
// Units come only from FinPrim, never worked out from our own orders. FinPrim fills this once the registrar's (RTA's)
// files are processed, so a purchase can be paid and still not be here: those are returned as `processing`.

type FpScheme = {
  isin: string; name?: string; type?: string
  holdings?: { as_on?: string; units?: number; redeemable_units?: number }
  market_value?: { amount?: number; redeemable_amount?: number }
  invested_value?: { amount?: number }
  nav?: { as_on?: string; value?: number }
}
type FpHoldings = { folios?: { folio_number: string; schemes?: FpScheme[] }[] }

export const invalid = (field: string, msg: string) => new ApiError(400, 'validation_failed', msg, { [field]: [msg] })
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`
/** FinPrim uses 999999999 for "no maximum". */
export const maxOf = (n?: number | null) => (n && n < 99_999_999 ? n : null)

const num = (x: unknown): number | null => (x === null || x === undefined || x === '' || Number.isNaN(Number(x)) ? null : Number(x))
const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places

function holdingView(folio: string, s: FpScheme) {
  const value = num(s.market_value?.amount)
  const invested = num(s.invested_value?.amount)
  const gain = value !== null && invested !== null ? round(value - invested) : null
  return {
    isin: s.isin, folio_number: folio, name: s.name ?? s.isin,
    units: num(s.holdings?.units) ?? 0, redeemable_units: num(s.holdings?.redeemable_units) ?? 0,
    value, redeemable_amount: num(s.market_value?.redeemable_amount) ?? 0, invested,
    gain, gain_percent: gain !== null && invested ? round((gain / invested) * 100) : null,
    nav: num(s.nav?.value), nav_date: s.nav?.as_on ?? null, as_on: s.holdings?.as_on ?? null,
  }
}
export type Holding = ReturnType<typeof holdingView>

/** The user's holdings straight from FinPrim: one row per folio and fund that still has units. */
export async function readHoldings(user: Row): Promise<Holding[]> {
  const { accountOldId } = await setupOf(user)
  if (accountOldId === null) throw new ApiError(409, 'not_ready', 'Your investment account isn’t ready yet')
  const r = await fp<FpHoldings>('GET', `/api/oms/investment_accounts/${accountOldId}/holdings`, { userId: user._id })
  return (r.folios ?? []).flatMap((f) => (f.schemes ?? []).map((s) => holdingView(f.folio_number, s))).filter((h) => h.units > 0)
}

/** The user's folios of one fund. */
export const holdingsOf = async (user: Row, isin: string) => (await readHoldings(user)).filter((h) => h.isin === isin)

/** The holding to take money from. Refused unless this user has that fund in that folio, with units free to sell. */
export async function sellableHolding(user: Row, isin: string, folio: string): Promise<Holding> {
  const h = (await holdingsOf(user, isin)).find((x) => x.folio_number === folio)
  if (!h) throw new ApiError(409, 'not_held', 'You don’t hold this fund in that folio')
  if (h.redeemable_units <= 0) throw new ApiError(409, 'nothing_redeemable', 'None of your units in this fund can be sold yet')
  return h
}

/** Purchases that are with the fund house: money is on its way in, units not allotted yet (our copies). */
async function processing(user: Row) {
  const db = await appDb()
  const rows = await db.collection('fp_purchases').find({ user_id: user._id, state: { $in: ['confirmed', 'submitted'] } }).sort({ created_at: -1 }).limit(100).toArray()
  const oldIds = rows.map((r) => r.data?.old_id).filter((x) => typeof x === 'number')
  const paid = await db.collection('fp_payments').find({ user_id: user._id, state: 'SUCCESS', 'data.amc_order_ids': { $in: oldIds } }).toArray()
  const paidIds = new Set(paid.flatMap((p) => (p.data?.amc_order_ids ?? []) as number[]))
  return rows.filter((r) => paidIds.has(r.data?.old_id))
}

export async function holdingsView(user: Row) {
  const [holdings, waiting] = await Promise.all([readHoldings(user), processing(user)])
  const names = await fundNames([...new Set([...holdings.map((h) => h.isin), ...waiting.map((r) => r.data?.scheme as string)])])
  const fundOf = (isin: string, name: string) => names.get(isin) ?? { name, fund_house: null }
  // A total is only shown when every holding has that figure; a partial sum would look like a loss.
  const sum = (pick: (h: Holding) => number | null) => (holdings.every((h) => pick(h) !== null) ? round(holdings.reduce((t, h) => t + pick(h)!, 0)) : null)
  const value = sum((h) => h.value)
  const invested = sum((h) => h.invested)
  const gain = value !== null && invested !== null ? round(value - invested) : null
  return {
    totals: { value, invested, gain, gain_percent: gain !== null && invested ? round((gain / invested) * 100) : null },
    holdings: holdings.map(({ name, ...h }) => ({ ...h, fund: fundOf(h.isin, name) })),
    processing: waiting.map((r) => ({
      order_id: r.fp_id as string, isin: r.data?.scheme as string, fund: fundOf(r.data?.scheme, r.data?.scheme),
      amount: r.data?.amount as number, state: r.state as string, sip_id: (r.data?.plan as string) ?? null,
      scheduled_on: (r.data?.scheduled_on as string) ?? null,
    })),
  }
}
