import { ApiError } from '../http'
import { fpRaw } from '../finprim'
import { checkLimits, isIsin, LIMIT_RULES, type SchemePlan } from './limits'

// Server side of the fund limits: looks a fund up on FinPrim (Fund Scheme V2) and keeps it for 10 minutes,
// so typing an ISIN and then placing the order costs one FinPrim call, not several.

const TTL = 10 * 60_000
const cache = new Map<string, { at: number; plan: SchemePlan | null }>()

/** The fund on the cybrillapoa gateway, or null when FinPrim doesn't have that ISIN (404). */
export async function getSchemePlan(isin: string): Promise<SchemePlan | null> {
  const key = isin.trim().toUpperCase()
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.plan
  const r = await fpRaw('GET', `/v2/mf_scheme_plans/cybrillapoa/${encodeURIComponent(key)}?expand=mf_scheme,mf_fund`)
  if (r.status === 404) { cache.set(key, { at: Date.now(), plan: null }); return null }
  if (r.status < 200 || r.status >= 300) throw new ApiError(502, 'finprim_unavailable', `Could not look up ${key} on FinPrim (HTTP ${r.status})`)
  const plan = r.data as SchemePlan
  cache.set(key, { at: Date.now(), plan })
  return plan
}

/** Whether the app can sell this plan: active on the gateway, a Regular plan (our ARN can't sell Direct), open to lumpsum. */
export const canSell = (plan: SchemePlan) => plan.active && (!plan.type || plan.type === 'regular') && plan.thresholds?.some((t) => t.type === 'lumpsum')

const LIST_TTL = 60 * 60_000
let listCache: { at: number; isins: Set<string> } | null = null
let listing: Promise<Set<string>> | null = null

/**
 * Every ISIN the app can sell, from FinPrim's list of the gateway's plans
 * (GET /v2/mf_scheme_plans/cybrillapoa?expand=mf_scheme,mf_fund&size=100&page=N, pages from 0; not in the docs, but the
 * sandbox answers it, 485 plans in 5 pages). Kept for an hour; each plan also fills the per-ISIN cache above.
 */
export async function sellableIsins(): Promise<Set<string>> {
  if (listCache && Date.now() - listCache.at < LIST_TTL) return listCache.isins
  listing ??= (async () => {
    const isins = new Set<string>()
    for (let page = 0; page < 200; page++) {
      const r = await fpRaw('GET', '/v2/mf_scheme_plans/cybrillapoa', { query: { expand: 'mf_scheme,mf_fund', size: '100', page: String(page) } })
      if (r.status !== 200) throw new ApiError(502, 'finprim_unavailable', `Could not load the funds FinPrim sells (HTTP ${r.status})`)
      const d = r.data as { data: SchemePlan[]; last: boolean }
      for (const plan of d.data) {
        cache.set(plan.isin, { at: Date.now(), plan })
        if (canSell(plan)) isins.add(plan.isin)
      }
      if (d.last || !d.data.length) break
    }
    listCache = { at: Date.now(), isins }
    return isins
  })().finally(() => { listing = null })
  return listing
}

/**
 * Throws a 400 (with one message per field) when an order or plan body is outside its fund's limits.
 * Handles a single body and batch bodies ({ mf_purchases: [...] }).
 */
export async function assertWithinLimits(resourceKey: string, body: Record<string, unknown>) {
  const rules = LIMIT_RULES[resourceKey]
  if (!rules) return
  const items = Array.isArray(body.mf_purchases) ? (body.mf_purchases as Record<string, unknown>[]) : [body]
  const isins = [...new Set(items.flatMap((it) => rules.map((r) => it[r.field]).filter(isIsin).map((v) => v.trim().toUpperCase())))]
  const plans = Object.fromEntries(await Promise.all(isins.map(async (i) => [i, await getSchemePlan(i)] as const)))
  for (const [n, item] of items.entries()) {
    const errors = checkLimits(resourceKey, item, plans)
    if (Object.keys(errors).length) {
      const where = items.length > 1 ? ` (order ${n + 1})` : ''
      throw new ApiError(400, 'outside_scheme_limits', `${Object.values(errors)[0]}${where}`, errors)
    }
  }
}
