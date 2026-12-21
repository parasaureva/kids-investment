import type { NextRequest } from 'next/server'
import type { Document } from 'mongodb'
import { referencesDb } from '@/lib/db'
import { escapeRegex, fundCardFromRow } from '@/lib/funds'
import { titleText } from '@/lib/fund-sync'
import { handle, ok } from '@/lib/http'

// Browse funds (no login or KYC needed): every fund in poa_references.fp_funds, i.e. every Treasury scheme_master ISIN
// for which FinPrim's Fund Scheme V2 returned data (src/lib/fund-sync.ts). Everything shown comes from FinPrim.
// GET /api/funds?q=flexi&amc=ICICI%20Prudential%20Mutual%20Fund&option=growth&sort=name&page=1&limit=20
const SORTS: Record<string, Document> = {
  name: { mf_scheme_name: 1, option: 1 },
  fund_house: { mf_fund_name: 1, mf_scheme_name: 1 },
}

export const GET = handle(async (req: NextRequest) => {
  const p = req.nextUrl.searchParams
  const page = Math.max(1, Number(p.get('page')) || 1)
  const limit = Math.min(100, Math.max(1, Number(p.get('limit')) || 20))

  // Only funds FinPrim marks active: an inactive one (closed, merged…) stays stored but isn't listed. Its own page
  // (/funds/:isin) still opens for people who hold it; buying is refused there (fundAvailability).
  const filter: Document = { active: true }
  // Search: an ISIN finds that fund; otherwise every word must appear in the fund name or fund house (any order, any case).
  const words = (p.get('q') ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8)
  if (words.length === 1 && /^IN[A-Z0-9]{10}$/i.test(words[0])) {
    filter.isin = words[0].toUpperCase()
  } else if (words.length) {
    filter.$and = words.map((w) => {
      const re = { $regex: escapeRegex(w), $options: 'i' }
      return { $or: [{ mf_scheme_name: re }, { mf_fund_name: re }] }
    })
  }
  // The fund-house filter gets the name as shown (title case); FinPrim stores it in capitals.
  if (p.get('amc')) filter.mf_fund_name = { $regex: `^${escapeRegex(p.get('amc')!)}$`, $options: 'i' }
  if (p.get('option') === 'growth') filter.option = 'growth'
  if (p.get('option') === 'idcw') filter.option = { $regex: '^idcw' }
  const sort = SORTS[p.get('sort') ?? 'name'] ?? SORTS.name

  const col = (await referencesDb()).collection('fp_funds')
  const [total, rows, houses] = await Promise.all([
    col.countDocuments(filter),
    col.find(filter, { projection: { _id: 0 } }).sort({ ...sort, isin: 1 }).skip((page - 1) * limit).limit(limit).toArray(),
    page === 1 ? col.distinct('mf_fund_name', { active: true }) : Promise.resolve(null),
  ])
  return ok({
    page, limit, total, has_more: page * limit < total,
    funds: rows.map(fundCardFromRow),
    ...(houses ? { facets: { fund_houses: (houses as string[]).filter(Boolean).map((h) => titleText(h)).sort() } } : {}),
  })
})
