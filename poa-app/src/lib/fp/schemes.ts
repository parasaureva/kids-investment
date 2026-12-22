import { ApiError } from '../http'
import { fpRaw } from '../finprim'
import type { SchemePlan } from './limits'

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

/**
 * Every plan on the cybrillapoa gateway, from FinPrim's list
 * (GET /v2/mf_scheme_plans/cybrillapoa?expand=mf_scheme,mf_fund&size=100&page=N, pages from 0; not in the docs, but FinPrim
 * answers it: 485 plans in 5 pages in the sandbox). Each plan also fills the per-ISIN cache above. Used by the fund sync.
 */
export async function listSchemePlans(): Promise<SchemePlan[]> {
  const plans: SchemePlan[] = []
  for (let page = 0; page < 500; page++) {
    const r = await fpRaw('GET', '/v2/mf_scheme_plans/cybrillapoa', { query: { expand: 'mf_scheme,mf_fund', size: '100', page: String(page) } })
    if (r.status !== 200) throw new ApiError(502, 'finprim_unavailable', `Could not load the funds FinPrim sells (HTTP ${r.status})`)
    const d = r.data as { data: SchemePlan[]; last: boolean }
    for (const plan of d.data) {
      cache.set(plan.isin, { at: Date.now(), plan })
      plans.push(plan)
    }
    if (d.last || !d.data.length) break
  }
  return plans
}
